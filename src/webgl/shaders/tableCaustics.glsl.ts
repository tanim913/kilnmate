export const TABLE_CAUSTICS_VERTEX = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const TABLE_CAUSTICS_FRAGMENT = /* glsl */ `
  precision highp float;

  varying vec3 vWorldPos;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uShaderMode;       // 0.0 = rain nocturne, 1.0 = kiln charred cedar
  uniform vec3 uTableBase;
  uniform vec3 uAccentColor;
  uniform vec3 uKeyLightColor;
  uniform float uRippleAmplitude;
  uniform float uRippleFrequency;
  uniform float uCausticIntensity;
  uniform float uGrainStrength;
  uniform vec3 uActiveWorldPos;
  uniform float uActiveIntensity;
  uniform vec3 uCheckWorldPos;
  uniform float uCheckIntensity;
  uniform float uRainBoost;        // 1 = normal; >1 intensifies (time scramble / eval tension)
  uniform float uClean;            // 1 = clean theme: a plain, evenly lit table

  #ifndef QUALITY
  #define QUALITY 2
  #endif

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  // Computes expanding concentric raindrop ripples with distance-band anti-aliasing.
  float rainRippleField(vec2 p, float t, float freq, float aaFade) {
    float accum = 0.0;
    vec2 cell = floor(p);
    vec2 local = fract(p);

    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 neighbor = cell + vec2(float(i), float(j));
        float rnd = hash21(neighbor);
        vec2 center = vec2(rnd, fract(rnd * 17.31)) + vec2(float(i), float(j)) - local;
        float life = fract(t * 0.38 + rnd * 6.2831);
        float d = length(center);
        float ringRadius = life * 1.25;
        float gap = abs(d - ringRadius);
        // exp(-0.8 * 6.8) < 0.005: rings this far from the pixel add nothing visible.
        if (gap < 0.8) {
          float ring = sin((d - ringRadius) * freq * 2.4);
          float env = exp(-gap * 6.8) * (1.0 - life) * smoothstep(0.0, 0.08, life);
          accum += ring * env;
        }
      }
    }
    return accum * aaFade;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float radialDist = length(p);

    // Mask out directly underneath the opaque board core while letting rim glow spill out.
    float boardHalf = 4.42;
    vec2 boxDist = abs(p) - vec2(boardHalf);
    float outsideBoard = length(max(boxDist, 0.0));

    // Smooth anti-aliasing attenuation at grazing horizon angles so ripples never pixelate.
    float pixelFootprint = max(fwidth(p.x), fwidth(p.y));
    float aaFade = smoothstep(0.45, 0.06, pixelFootprint) * smoothstep(18.0, 5.0, radialDist);

    // Only shade the world(s) actually visible: both run only while morphing between them.
    vec3 rainColor = vec3(0.0);
    vec3 kilnColor = vec3(0.0);
    if (uShaderMode < 0.999 && uClean < 0.999) {
      // --- Mode 0: Blue-Hour Wet Obsidian & Rain Caustics ---
      float r1 = rainRippleField(p * 0.40, uTime, uRippleFrequency * 0.85, aaFade);
      #if QUALITY >= 1
      float r2 = rainRippleField(p * 0.72 + vec2(4.2, -2.7), uTime * 1.08 + 1.4, uRippleFrequency, aaFade);
      #else
      float r2 = r1 * 0.6;
      #endif
      float rainWave = (r1 * 0.65 + r2 * 0.42) * uRippleAmplitude * uRainBoost;

      float horizonFade = smoothstep(4.0, 17.5, radialDist);
      vec3 deepCobalt = mix(uTableBase, uKeyLightColor * 0.34 + vec3(0.05, 0.13, 0.30), 0.58);
      vec3 cobaltPool = mix(deepCobalt, uTableBase * 0.62, horizonFade);

      // Localized upper-right & upper-left amber transit reflections (never a full-width brown band)
      float rightPool = exp(-pow((p.x - 6.8) * 0.24, 2.0)) * exp(-pow((p.y + 7.2) * 0.26, 2.0));
      float leftPool = exp(-pow((p.x + 8.0) * 0.26, 2.0)) * exp(-pow((p.y + 5.8) * 0.28, 2.0)) * 0.55;
      float streakBands = 0.55 + 0.45 * sin((p.x * 0.9 - p.y * 1.1) + rainWave * 1.6 + uTime * 0.2);
      float amberReflections = (rightPool + leftPool) * streakBands * smoothstep(1.2, 3.8, outsideBoard) * aaFade;

      float rippleSpecular = pow(clamp(rainWave * 0.58 + 0.05, 0.0, 1.0), 1.55) * uCausticIntensity * 0.34 * mix(1.0, uRainBoost, 0.5);
      rainColor = cobaltPool;
      rainColor += mix(uKeyLightColor, vec3(0.42, 0.68, 1.0), 0.4) * rippleSpecular;
      rainColor += uAccentColor * amberReflections * 0.48 * (0.65 + 0.35 * uCausticIntensity);

      // Subtle cool cobalt board-edge specular halo
      float boardHalo = exp(-outsideBoard * 1.05) * 0.16;
      rainColor += uKeyLightColor * boardHalo;

    }
    if (uShaderMode > 0.001 && uClean < 0.999) {
      // --- Mode 1: Kiln Charred Shou-Sugi-Ban Cedar & Heat Shimmer ---
      float grainWave = sin(p.x * 16.0 + noise2(p * vec2(2.0, 0.35)) * 6.5);
      float fineGrain = noise2(p * vec2(18.0, 2.5));
      float cedarGrain = mix(grainWave * 0.5 + 0.5, fineGrain, 0.45) * uGrainStrength;
      vec3 cedarBase = uTableBase * (0.78 + 0.42 * cedarGrain);

      float kilnSpot = exp(-radialDist * radialDist * 0.016);
      kilnColor = cedarBase + uKeyLightColor * kilnSpot * 0.14;

      // Concentric thermal shimmer caustics around the active board square
      float activeDist = length(p - uActiveWorldPos.xz);
      float concentric = sin(activeDist * uRippleFrequency * 1.15 - uTime * 2.2);
      float heatEnvelope = exp(-outsideBoard * 0.42) * smoothstep(0.05, 1.4, outsideBoard);
      float kilnCaustic = max(0.0, concentric) * heatEnvelope * uRippleAmplitude * uCausticIntensity * 0.36;
      kilnColor += mix(uKeyLightColor, uAccentColor, 0.55) * kilnCaustic;

    }

    // Blend between Rain Nocturne (0.0) and Kiln Cedar (1.0)
    vec3 finalColor = mix(rainColor, kilnColor, clamp(uShaderMode, 0.0, 1.0));

    // Clean: a soft pool of light under the board and a contact shadow at its edge, nothing else.
    if (uClean > 0.001) {
      // A matte linen-like tabletop: crossing fibres and a faint mottle, fading out with distance.
      float pool = exp(-radialDist * radialDist * 0.005);
      float weave = noise2(p * vec2(34.0, 2.2)) * 0.5 + noise2(p * vec2(2.2, 34.0)) * 0.5;
      float mottle = noise2(p * 0.55) * 0.6 + noise2(p * 1.7) * 0.4;
      float texFade = aaFade * smoothstep(14.0, 4.0, radialDist);
      vec3 cleanColor = uTableBase * (0.8 + 0.34 * pool) * (0.95 + 0.07 * mottle + 0.09 * (weave - 0.5) * texFade);
      // Tight contact shadow at the board's foot, plus a soft one cast away from the key light.
      cleanColor *= 1.0 - 0.38 * exp(-outsideBoard * 2.4) * step(0.0001, outsideBoard);
      vec2 castP = p + vec2(0.55, 0.45);
      float castOut = length(max(abs(castP) - vec2(boardHalf), 0.0));
      cleanColor *= 1.0 - 0.3 * exp(-castOut * 0.9);
      finalColor = mix(finalColor, cleanColor, uClean);
    }

    // --- Live Game-State Floor Reflection (shared across worlds) ---
    if (uActiveIntensity > 0.01) {
      float selDist = length(p - uActiveWorldPos.xz);
      float selGlow = exp(-selDist * 0.55) * uActiveIntensity * 0.28;
      finalColor += uAccentColor * selGlow;
    }

    if (uCheckIntensity > 0.01) {
      float chkDist = length(p - uCheckWorldPos.xz);
      float pulse = 0.65 + 0.35 * sin(uTime * 5.0);
      float chkGlow = exp(-chkDist * 0.42) * uCheckIntensity * pulse * 0.42;
      finalColor += vec3(0.95, 0.26, 0.18) * chkGlow;
    }

    // Deep studio horizon vignette
    float vignette = smoothstep(26.0, 5.5, radialDist);
    finalColor *= mix(mix(0.4, 0.8, uClean), 1.0, vignette);

    gl_FragColor = vec4(finalColor, 1.0);
    // The clean table is shown as authored (like the squares and the backdrop); the atmospheric
    // worlds were tuned in linear output and keep it.
    gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(gl_FragColor).rgb, uClean);
  }
`;

/**
 * Instanced board tile shader: one draw call for all 64 squares.
 * Per-instance state arrives as attributes (smoothed on the CPU only while changing):
 *   aStateA = (selected, legalMove, captureTarget, lastMove)
 *   aStateB = (inCheck, hover, premove, userMark)
 *   aLight  = 1 for light squares
 */
export const BOARD_TILE_VERTEX = /* glsl */ `
  attribute vec4 aStateA;
  attribute vec4 aStateB;
  attribute float aLight;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec4 vStateA;
  varying vec4 vStateB;
  varying float vLight;

  void main() {
    vUv = uv;
    vStateA = aStateA;
    vStateB = aStateB;
    vLight = aLight;
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const BOARD_TILE_FRAGMENT = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec4 vStateA;
  varying vec4 vStateB;
  varying float vLight;

  uniform float uTime;
  uniform float uShaderMode;       // 0.0 = rain slate, 1.0 = kiln cedar/stone
  uniform vec3 uLightColor;
  uniform vec3 uDarkColor;
  uniform vec3 uAccentColor;
  uniform vec3 uKeyLightColor;
  uniform float uGrainStrength;
  uniform float uRoughness;
  uniform float uShowLegal;        // settings toggle for legal-move dots
  uniform float uClean;            // 1 = clean theme: flat colour, no grain or sheen

  float tileHash(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float tileNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(tileHash(i), tileHash(i + vec2(1.0, 0.0)), f.x),
      mix(tileHash(i + vec2(0.0, 1.0)), tileHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    float uSelected = vStateA.x;
    float uLegalMove = vStateA.y * uShowLegal;
    float uCaptureTarget = vStateA.z * uShowLegal;
    float uLastMove = vStateA.w;
    float uInCheck = vStateB.x;
    float uHover = vStateB.y;
    float uPremove = vStateB.z;
    float uMark = vStateB.w;

    vec2 centered = vUv - 0.5;
    float distCenter = length(centered);
    float edgeDist = max(abs(centered.x), abs(centered.y));

    vec3 baseColor = mix(uDarkColor, uLightColor, vLight);

    // Procedural material texture (brushed wet slate vs. mineral stoneware grain)
    float brushed = tileNoise(vec2(vWorldPos.x * 16.0, vWorldPos.z * 3.5));
    float mineral = tileNoise(vWorldPos.xz * 9.0);
    float tex = mix(brushed, mineral, uShaderMode);
    vec3 color = baseColor * mix(0.88 + tex * 0.22 * (0.4 + 0.6 * uGrainStrength), 1.0, uClean);

    // Wet glaze sheen
    vec3 lightDir = normalize(vec3(0.55, 0.82, 0.45));
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    vec3 halfDir = normalize(lightDir + viewDir);
    float specPow = mix(56.0, 18.0, uRoughness);
    float spec = pow(max(dot(vNormalW, halfDir), 0.0), specPow);
    float fres = pow(1.0 - max(dot(vNormalW, viewDir), 0.0), 3.0);
    float sheen = 1.0 - uClean * 0.85;
    color += uKeyLightColor * spec * mix(0.24, 0.14, uShaderMode) * sheen;
    color += mix(uKeyLightColor, uAccentColor, uShaderMode * 0.4) * fres * 0.09 * sheen;
    // Clean: satin lacquer over a fine, even surface (like a good printed or inlaid board),
    // a broad soft highlight from the overhead softbox, and gentle falloff across the board.
    if (uClean > 0.001) {
      float micro = tileNoise(vWorldPos.xz * 64.0) * 0.55 + tileNoise(vWorldPos.xz * 21.0) * 0.45;
      vec3 satinColor = baseColor * (0.982 + micro * 0.034);
      float softbox = pow(max(dot(vNormalW, halfDir), 0.0), 10.0);
      satinColor += vec3(1.0) * (softbox * 0.045 + fres * 0.05);
      satinColor *= 1.0 - 0.07 * smoothstep(1.5, 7.5, length(vWorldPos.xz - vec2(1.4, 1.2)));
      color = mix(color, satinColor, uClean);
    }

    // Mitered bevel seam
    float bevel = smoothstep(0.455, 0.495, edgeDist);
    color *= mix(1.0, mix(0.68, 0.86, uClean), bevel);

    // Last-move warm rim wash
    float wash = smoothstep(0.48, 0.34, edgeDist) * 0.14 + smoothstep(0.40, 0.46, edgeDist) * 0.28;
    color = mix(color, uAccentColor, wash * uLastMove * 0.65);

    // User square marks (right-click) — check crimson wash
    color = mix(color, vec3(0.89, 0.33, 0.26), uMark * 0.55);

    // Premove — cool cobalt wash
    color = mix(color, uKeyLightColor * 0.9, uPremove * 0.42);

    // Hover rim
    float hoverRim = smoothstep(0.38, 0.46, edgeDist) * (1.0 - smoothstep(0.46, 0.49, edgeDist));
    color += uKeyLightColor * hoverRim * uHover * 0.42;

    // Selected glow + perimeter pulse
    float pulse = 0.8 + 0.2 * sin(uTime * 3.2);
    float innerGlow = exp(-distCenter * distCenter * 4.5) * 0.42;
    float frame = smoothstep(0.38, 0.43, edgeDist) * (1.0 - smoothstep(0.46, 0.485, edgeDist));
    color += uAccentColor * (innerGlow + frame * 0.85) * pulse * uSelected;

    // Legal move marker
    float dotMask = 1.0 - smoothstep(0.11, 0.145, distCenter);
    float outerRing = smoothstep(0.24, 0.26, distCenter) * (1.0 - smoothstep(0.285, 0.305, distCenter));
    float marker = max(dotMask * 0.85, outerRing * 0.45);
    color = mix(color, mix(uAccentColor, vec3(1.0, 0.94, 0.84), 0.35), marker * uLegalMove);

    // Capture reticle
    float ring = smoothstep(0.33, 0.355, distCenter) * (1.0 - smoothstep(0.39, 0.415, distCenter));
    float capPulse = 0.78 + 0.22 * sin(uTime * 4.5);
    color = mix(color, uAccentColor * 1.2, ring * capPulse * uCaptureTarget);

    // King in check
    float chkPulse = 0.6 + 0.4 * sin(uTime * 6.0);
    float radial = exp(-distCenter * distCenter * 3.8);
    color += vec3(0.98, 0.24, 0.16) * radial * chkPulse * uInCheck * 0.9;

    gl_FragColor = vec4(color, 1.0);
    // Same output encoding as the lit pieces, so squares show the theme's colours as authored.
    #include <colorspace_fragment>
  }
`;

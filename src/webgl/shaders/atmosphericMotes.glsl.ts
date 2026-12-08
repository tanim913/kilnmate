export const MOTES_VERTEX = /* glsl */ `
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aScale;

  uniform float uTime;
  uniform float uShaderMode; // 0 = falling blue-hour rain mist, 1 = rising kiln embers
  uniform float uDensity;

  varying float vAlpha;

  void main() {
    vec3 pos = position;
    float t = uTime * aSpeed + aPhase;

    if (uShaderMode < 0.5) {
      // Gentle falling nocturnal rain-mist droplets
      pos.y = mod(pos.y - t * 2.2, 8.5) + 0.2;
      pos.x += sin(t * 0.6 + aPhase) * 0.08;
    } else {
      // Rising kiln dust & warm ember motes
      pos.y = mod(pos.y + t * 0.45, 7.5) + 0.2;
      pos.x += sin(t * 0.9 + aPhase) * 0.22;
      pos.z += cos(t * 0.7 + aPhase) * 0.22;
    }

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = aScale * (180.0 / max(-mvPos.z, 1.0)) * mix(0.75, 1.2, uShaderMode);

    float fadeY = smoothstep(0.2, 1.4, pos.y) * smoothstep(8.4, 5.5, pos.y);
    vAlpha = fadeY * uDensity * (0.35 + 0.45 * sin(t * 2.0 + aPhase));

    // Keep the board clear. Follow the line of sight through the mote down to the board plane:
    // if it lands on the board (or its trays), the mote would drift across the pieces on screen,
    // so it fades out there and only the table around the board keeps its rain and embers.
    vec3 sight = pos - cameraPosition;
    if (sight.y < -0.001) {
      vec3 hit = cameraPosition + sight * ((0.14 - cameraPosition.y) / sight.y);
      float reach = max(abs(hit.x), abs(hit.z));
      vAlpha *= smoothstep(4.6, 6.6, reach);
    }
  }
`;

export const MOTES_FRAGMENT = /* glsl */ `
  precision highp float;

  varying float vAlpha;
  uniform float uShaderMode;
  uniform vec3 uAccentColor;
  uniform vec3 uKeyLightColor;
  uniform float uClean;

  void main() {
    if (uClean > 0.999) discard;
    vec2 c = gl_PointCoord - 0.5;
    // Rain mode elongates vertically slightly; kiln mode is soft circular glow
    c.x *= mix(2.2, 1.0, uShaderMode);
    float d = length(c);
    if (d > 0.5) discard;

    float soft = pow(1.0 - d * 2.0, 1.8);
    vec3 tint = mix(uKeyLightColor, uAccentColor, uShaderMode * 0.8);
    gl_FragColor = vec4(tint, soft * clamp(vAlpha, 0.0, 0.85) * (1.0 - uClean));
  }
`;

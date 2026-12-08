import * as THREE from 'three';

export interface PieceShaderUniforms {
  uRimColor: { value: THREE.Color };
  uFresnelPower: { value: number };
  uCrackleIntensity: { value: number };
  uHighlight: { value: number };
  uIsWhite: { value: number };
  uCrackleMap: { value: THREE.Texture | null };
  /** World-space direction toward the key light; white pieces are shaded away from it. */
  uKeyDir: { value: THREE.Vector3 };
  /** 0 = flat (old look), 1 = full form shading on white pieces. */
  uFormStrength: { value: number };
  /** Darkens a white piece's silhouette edge so it keeps its outline on pale squares (0–1). */
  uInkEdge: { value: number };
}

/**
 * Augments a Three.js MeshStandardMaterial with custom GLSL Voronoi ceramic
 * crackle-glaze veining and Fresnel kiln/nocturne rim lighting while preserving
 * real PBR lighting and shadow maps.
 */
export interface DissolveUniforms {
  uDissolve: { value: number };
  uEmberColor: { value: THREE.Color };
}

/** Voronoi edge distance for ceramic glaze crazing / micro-crackle (two-pass F1 edge). */
const CRACKLE_GLSL = /* glsl */ `
vec2 pieceHash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

// Voronoi edge distance for ceramic glaze crazing / micro-crackle
float cracklePattern(vec2 uv) {
  vec2 n = floor(uv);
  vec2 f = fract(uv);
  float md = 8.0;
  vec2 mr = vec2(0.0);
  vec2 mg = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = pieceHash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
      }
    }
  }
  float edgeDist = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = mg + vec2(float(i), float(j));
      vec2 o = pieceHash22(n + g);
      vec2 r = g + o - f;
      if (dot(mr - r, mr - r) > 0.0001) {
        edgeDist = min(edgeDist, dot(0.5 * (mr + r), normalize(r - mr)));
      }
    }
  }
  return 1.0 - smoothstep(0.015, 0.065, edgeDist);
}
`;

// Glaze UVs are (atan(z, x) * 2.4, y * 5.2) in piece space: x spans ±7.54, y covers pieces up to 1.73 tall.
const CRACKLE_UV_MIN = new THREE.Vector2(-7.6, -0.6);
const CRACKLE_UV_SIZE = new THREE.Vector2(15.2, 9.6);

/**
 * The crackle pattern never changes, so it is rendered once into a texture (about 67 px per
 * Voronoi cell) and pieces sample it instead of running 18 hash evaluations per pixel.
 * Linear filtering without mipmaps, like the procedural version, so the atan seam stays clean.
 */
export function bakeCrackleTexture(renderer: THREE.WebGLRenderer): THREE.Texture {
  const target = new THREE.WebGLRenderTarget(1024, 640, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
  });
  const material = new THREE.ShaderMaterial({
    uniforms: { uMin: { value: CRACKLE_UV_MIN }, uSize: { value: CRACKLE_UV_SIZE } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform vec2 uMin;
      uniform vec2 uSize;
      ${CRACKLE_GLSL}
      void main() {
        gl_FragColor = vec4(vec3(cracklePattern(uMin + vUv * uSize)), 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(previous);
  material.dispose();
  quad.geometry.dispose();
  return target.texture;
}

export function createCeramicPieceMaterial(
  baseColor: string,
  roughness: number,
  isWhite: boolean,
  sharedUniforms: PieceShaderUniforms,
  dissolve?: DissolveUniforms,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(baseColor),
    roughness,
    metalness: isWhite ? 0.06 : 0.14,
    envMapIntensity: isWhite ? 0.42 : 0.7,
    // Baked occlusion in carved detail (the bishop's mitre cut); 1 everywhere else.
    vertexColors: true,
  });
  if (dissolve) {
    mat.transparent = false;
  }

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = sharedUniforms.uRimColor;
    shader.uniforms.uFresnelPower = sharedUniforms.uFresnelPower;
    shader.uniforms.uCrackleIntensity = sharedUniforms.uCrackleIntensity;
    shader.uniforms.uHighlight = sharedUniforms.uHighlight;
    shader.uniforms.uIsWhite = { value: isWhite ? 1.0 : 0.0 };
    shader.uniforms.uCrackleMap = sharedUniforms.uCrackleMap;
    shader.uniforms.uKeyDir = sharedUniforms.uKeyDir;
    shader.uniforms.uFormStrength = sharedUniforms.uFormStrength;
    shader.uniforms.uInkEdge = sharedUniforms.uInkEdge;
    shader.uniforms.uDissolve = dissolve ? dissolve.uDissolve : { value: 0 };
    shader.uniforms.uEmberColor = dissolve ? dissolve.uEmberColor : { value: new THREE.Color('#f09c38') };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPieceLocalPos;
        varying vec3 vPieceWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPieceLocalPos = position;
        vPieceWorldNormal = normalize(mat3(modelMatrix) * normal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPieceLocalPos;
        varying vec3 vPieceWorldNormal;
        uniform vec3 uRimColor;
        uniform float uFresnelPower;
        uniform float uCrackleIntensity;
        uniform float uHighlight;
        uniform float uIsWhite;
        uniform float uDissolve;
        uniform vec3 uEmberColor;

        float dissolveNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n = dot(i, vec3(1.0, 57.0, 113.0));
          vec4 h = fract(sin(vec4(n, n + 1.0, n + 57.0, n + 58.0)) * 43758.5453);
          vec4 h2 = fract(sin(vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0)) * 43758.5453);
          float a = mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
          float b = mix(mix(h2.x, h2.y, f.x), mix(h2.z, h2.w, f.x), f.y);
          return mix(a, b, f.z);
        }

        uniform sampler2D uCrackleMap;
        uniform vec3 uKeyDir;
        uniform float uFormStrength;
        uniform float uInkEdge;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float dissolveField = 0.0;
        if (uDissolve > 0.0) {
          // Burn upward from the base with crackle-shaped noise; fragments below the front are discarded.
          dissolveField = dissolveNoise(vPieceLocalPos * 9.0) * 0.55 + (1.0 - vPieceLocalPos.y / 1.6) * 0.45;
          if (dissolveField < uDissolve) discard;
        }
        vec2 glazeUv = vec2(atan(vPieceLocalPos.z, vPieceLocalPos.x) * 2.4, vPieceLocalPos.y * 5.2);
        float crazing = texture2D(uCrackleMap, (glazeUv - vec2(${CRACKLE_UV_MIN.x.toFixed(2)}, ${CRACKLE_UV_MIN.y.toFixed(2)})) / vec2(${CRACKLE_UV_SIZE.x.toFixed(2)}, ${CRACKLE_UV_SIZE.y.toFixed(2)})).r;
        float veinTint = uIsWhite > 0.5 ? -0.14 : 0.09;
        diffuseColor.rgb *= (1.0 + crazing * uCrackleIntensity * veinTint);`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        // Form shading for pale glaze: the sky fill, back fill and rim light otherwise light every
        // side of a white piece equally and the silhouette reads as a flat cut-out. Fill light is
        // reduced on the side facing away from the key light, and the foot darkens where it meets
        // the board. The key-lit side keeps its full brightness.
        if (uIsWhite > 0.5 && uFormStrength > 0.0) {
          float keyFacing = clamp(dot(normalize(vPieceWorldNormal), uKeyDir) * 0.5 + 0.5, 0.0, 1.0);
          float sideShade = mix(0.34, 1.0, smoothstep(0.1, 0.9, keyFacing));
          // Darker at the foot, lifting toward the crown, like glaze under a top light.
          float footShade = mix(0.5, 1.0, smoothstep(0.0, 0.32, vPieceLocalPos.y)) * mix(0.8, 1.0, smoothstep(0.1, 1.2, vPieceLocalPos.y));
          float shade = mix(1.0, sideShade * footShade, uFormStrength);
          reflectedLight.indirectDiffuse *= shade;
          reflectedLight.directDiffuse *= mix(shade, 1.0, keyFacing * keyFacing);
          reflectedLight.indirectSpecular *= mix(1.0, footShade, uFormStrength);
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 viewDirW = normalize(vViewPosition);
        float fresnel = pow(1.0 - clamp(abs(dot(normalize(vNormal), viewDirW)), 0.0, 1.0), max(1.3, uFresnelPower * 0.82));
        float rimBoost = uIsWhite > 0.5 ? 0.22 * (1.0 - uInkEdge * 0.7) : 0.68;
        gl_FragColor.rgb += uRimColor * fresnel * (rimBoost + uHighlight * 0.45);
        if (uIsWhite > 0.5 && uInkEdge > 0.0) {
          // A soft dark contour where the surface turns away from the eye: the silhouette stays
          // legible against pale squares and bright backgrounds.
          float edge = 1.0 - clamp(abs(dot(normalize(vNormal), viewDirW)), 0.0, 1.0);
          gl_FragColor.rgb *= 1.0 - uInkEdge * 0.5 * smoothstep(0.55, 0.95, edge);
        }
        if (uDissolve > 0.0) {
          float ember = 1.0 - smoothstep(0.0, 0.07, dissolveField - uDissolve);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uEmberColor * 2.2, ember);
        }
        #include <dithering_fragment>`,
      );
  };

  mat.customProgramCacheKey = () => `ceramic-piece-${isWhite ? 'w' : 'b'}${dissolve ? '-dissolve' : ''}`;
  return mat;
}

import * as THREE from 'three';

export interface PieceShaderUniforms {
  uRimColor: { value: THREE.Color };
  uFresnelPower: { value: number };
  uCrackleIntensity: { value: number };
  uHighlight: { value: number };
  uIsWhite: { value: number };
}

/**
 * Augments a Three.js MeshStandardMaterial with custom GLSL Voronoi ceramic
 * crackle-glaze veining and Fresnel kiln/nocturne rim lighting while preserving
 * real PBR lighting and shadow maps.
 */
export function createCeramicPieceMaterial(
  baseColor: string,
  roughness: number,
  isWhite: boolean,
  sharedUniforms: PieceShaderUniforms,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(baseColor),
    roughness,
    metalness: isWhite ? 0.06 : 0.14,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = sharedUniforms.uRimColor;
    shader.uniforms.uFresnelPower = sharedUniforms.uFresnelPower;
    shader.uniforms.uCrackleIntensity = sharedUniforms.uCrackleIntensity;
    shader.uniforms.uHighlight = sharedUniforms.uHighlight;
    shader.uniforms.uIsWhite = { value: isWhite ? 1.0 : 0.0 };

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
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 glazeUv = vec2(atan(vPieceLocalPos.z, vPieceLocalPos.x) * 2.4, vPieceLocalPos.y * 5.2);
        float crazing = cracklePattern(glazeUv);
        float veinTint = uIsWhite > 0.5 ? -0.14 : 0.09;
        diffuseColor.rgb *= (1.0 + crazing * uCrackleIntensity * veinTint);`,
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 viewDirW = normalize(vViewPosition);
        float fresnel = pow(1.0 - clamp(abs(dot(normalize(vNormal), viewDirW)), 0.0, 1.0), max(1.3, uFresnelPower * 0.82));
        float rimBoost = uIsWhite > 0.5 ? 0.22 : 0.68;
        gl_FragColor.rgb += uRimColor * fresnel * (rimBoost + uHighlight * 0.45);
        #include <dithering_fragment>`,
      );
  };

  mat.customProgramCacheKey = () => `ceramic-piece-${isWhite ? 'w' : 'b'}`;
  return mat;
}

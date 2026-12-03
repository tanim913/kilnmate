import * as THREE from 'three';
import type { PieceSymbol } from 'chess.js';

function createLathe(points: Array<[number, number]>, segments = 32): THREE.BufferGeometry {
  const vecs = points.map(([x, y]) => new THREE.Vector2(x, y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return geo;
}

function mergeGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;

  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of nonIndexed) {
    totalVerts += g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const g of nonIndexed) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    positions.set(pos.array as Float32Array, offset * 3);
    normals.set(norm.array as Float32Array, offset * 3);
    if (uv) {
      uvs.set(uv.array as Float32Array, offset * 2);
    }
    offset += pos.count;
    totalIdx += pos.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  void totalIdx;
  return merged;
}

function buildPawnGeometry(): THREE.BufferGeometry {
  return createLathe([
    [0.0, 0.0],
    [0.31, 0.0],
    [0.31, 0.07],
    [0.25, 0.14],
    [0.2, 0.22],
    [0.14, 0.44],
    [0.11, 0.56],
    [0.17, 0.6],
    [0.12, 0.64],
    [0.17, 0.76],
    [0.14, 0.87],
    [0.07, 0.93],
    [0.0, 0.94],
  ]);
}

function buildRookGeometry(): THREE.BufferGeometry {
  const base = createLathe([
    [0.0, 0.0],
    [0.34, 0.0],
    [0.34, 0.08],
    [0.27, 0.16],
    [0.23, 0.24],
    [0.19, 0.72],
    [0.25, 0.8],
    [0.26, 0.92],
    [0.18, 0.92],
    [0.18, 0.84],
    [0.0, 0.84],
  ]);

  const parts: THREE.BufferGeometry[] = [base];
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const merlon = new THREE.BoxGeometry(0.11, 0.14, 0.09);
    merlon.translate(0, 0.98, 0.21);
    merlon.rotateY(angle);
    parts.push(merlon);
  }
  return mergeGeometries(parts);
}

function buildBishopGeometry(): THREE.BufferGeometry {
  const body = createLathe([
    [0.0, 0.0],
    [0.33, 0.0],
    [0.33, 0.08],
    [0.26, 0.16],
    [0.18, 0.3],
    [0.13, 0.64],
    [0.19, 0.7],
    [0.13, 0.75],
    [0.19, 0.92],
    [0.13, 1.09],
    [0.04, 1.19],
    [0.0, 1.2],
  ]);

  const finial = new THREE.SphereGeometry(0.055, 16, 12);
  finial.translate(0, 1.24, 0);

  return mergeGeometries([body, finial]);
}

function buildKnightGeometry(): THREE.BufferGeometry {
  const pedestal = createLathe([
    [0.0, 0.0],
    [0.34, 0.0],
    [0.34, 0.08],
    [0.27, 0.16],
    [0.23, 0.25],
    [0.0, 0.25],
  ]);

  // Sculpted stylized equine silhouette extruded with chamfered bevels.
  const shape = new THREE.Shape();
  shape.moveTo(-0.18, 0.23);
  shape.lineTo(0.18, 0.23);
  shape.bezierCurveTo(0.22, 0.45, 0.19, 0.78, 0.08, 1.02);
  shape.lineTo(0.12, 1.15); // ear tip
  shape.lineTo(0.01, 1.08);
  shape.lineTo(-0.08, 1.06);
  shape.lineTo(-0.24, 0.87); // muzzle top
  shape.lineTo(-0.22, 0.75); // muzzle front
  shape.lineTo(-0.09, 0.75); // jaw
  shape.bezierCurveTo(-0.13, 0.62, -0.17, 0.45, -0.18, 0.23);

  const head = new THREE.ExtrudeGeometry(shape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.04,
    bevelSegments: 3,
    curveSegments: 14,
  });
  head.translate(0, 0, -0.08);
  head.rotateY(Math.PI * 0.5);
  head.computeVertexNormals();

  return mergeGeometries([pedestal, head]);
}

function buildQueenGeometry(): THREE.BufferGeometry {
  const body = createLathe([
    [0.0, 0.0],
    [0.36, 0.0],
    [0.36, 0.09],
    [0.29, 0.18],
    [0.21, 0.34],
    [0.14, 0.84],
    [0.21, 0.92],
    [0.15, 0.98],
    [0.24, 1.24],
    [0.18, 1.28],
    [0.08, 1.25],
    [0.0, 1.29],
  ]);

  const parts: THREE.BufferGeometry[] = [body];
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const pearl = new THREE.SphereGeometry(0.042, 12, 10);
    pearl.translate(Math.cos(angle) * 0.21, 1.31, Math.sin(angle) * 0.21);
    parts.push(pearl);
  }
  const apex = new THREE.SphereGeometry(0.065, 16, 12);
  apex.translate(0, 1.37, 0);
  parts.push(apex);

  return mergeGeometries(parts);
}

function buildKingGeometry(): THREE.BufferGeometry {
  const body = createLathe([
    [0.0, 0.0],
    [0.38, 0.0],
    [0.38, 0.09],
    [0.31, 0.19],
    [0.22, 0.36],
    [0.15, 0.92],
    [0.23, 1.0],
    [0.16, 1.06],
    [0.23, 1.3],
    [0.17, 1.36],
    [0.0, 1.37],
  ]);

  const stem = new THREE.BoxGeometry(0.06, 0.24, 0.06);
  stem.translate(0, 1.49, 0);

  const arm = new THREE.BoxGeometry(0.18, 0.06, 0.06);
  arm.translate(0, 1.52, 0);

  return mergeGeometries([body, stem, arm]);
}

export type PieceGeometryMap = Record<PieceSymbol, THREE.BufferGeometry>;

export function createPieceGeometries(): PieceGeometryMap {
  return {
    p: buildPawnGeometry(),
    r: buildRookGeometry(),
    n: buildKnightGeometry(),
    b: buildBishopGeometry(),
    q: buildQueenGeometry(),
    k: buildKingGeometry(),
  };
}

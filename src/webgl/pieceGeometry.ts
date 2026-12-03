import * as THREE from 'three';
import type { PieceSymbol } from 'chess.js';

let latheSegments = 32;

function createLathe(points: Array<[number, number]>, segments = latheSegments): THREE.BufferGeometry {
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
    [0.24, 0.22],
    [0.25, 0.26],
    [0.0, 0.26],
  ]);

  // Sculpted horse-head profile (muzzle toward -X before rotation): arched neck, crest,
  // pricked ear, dished forehead, rounded muzzle, defined jaw and throat line.
  const shape = new THREE.Shape();
  shape.moveTo(0.2, 0.22);
  shape.bezierCurveTo(0.25, 0.38, 0.23, 0.52, 0.18, 0.64);
  shape.bezierCurveTo(0.15, 0.78, 0.13, 0.93, 0.07, 1.03);
  shape.lineTo(0.1, 1.18); // ear tip
  shape.lineTo(0.01, 1.08);
  shape.bezierCurveTo(-0.05, 1.07, -0.12, 1.01, -0.17, 0.93);
  shape.bezierCurveTo(-0.22, 0.87, -0.27, 0.81, -0.28, 0.74);
  shape.bezierCurveTo(-0.28, 0.69, -0.25, 0.66, -0.2, 0.66);
  shape.bezierCurveTo(-0.15, 0.66, -0.1, 0.66, -0.06, 0.7);
  shape.bezierCurveTo(-0.05, 0.6, -0.13, 0.52, -0.15, 0.42);
  shape.bezierCurveTo(-0.18, 0.32, -0.2, 0.27, -0.2, 0.22);
  shape.closePath();

  const depth = 0.22;
  const head = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.045,
    bevelSegments: 4,
    curveSegments: 20,
  });
  head.translate(0, 0, -depth / 2);
  head.rotateY(Math.PI * 0.5);
  head.computeVertexNormals();

  // Mane: a narrower ridge following the crest, slightly proud of the head.
  const mane = new THREE.Shape();
  mane.moveTo(0.21, 0.4);
  mane.bezierCurveTo(0.27, 0.56, 0.22, 0.8, 0.12, 1.0);
  mane.lineTo(0.07, 0.98);
  mane.bezierCurveTo(0.15, 0.8, 0.18, 0.58, 0.15, 0.42);
  mane.closePath();
  const maneGeo = new THREE.ExtrudeGeometry(mane, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 14,
  });
  maneGeo.translate(0, 0, -0.03);
  maneGeo.rotateY(Math.PI * 0.5);
  maneGeo.computeVertexNormals();

  // Eyes: small spheres on both cheeks.
  const eyeL = new THREE.SphereGeometry(0.022, 10, 8);
  eyeL.translate(0.135, 0.93, 0.07);
  const eyeR = new THREE.SphereGeometry(0.022, 10, 8);
  eyeR.translate(-0.135, 0.93, 0.07);

  return mergeGeometries([pedestal, head, maneGeo, eyeL, eyeR]);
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

export function createPieceGeometries(segments = 32): PieceGeometryMap {
  latheSegments = segments;
  return {
    p: buildPawnGeometry(),
    r: buildRookGeometry(),
    n: buildKnightGeometry(),
    b: buildBishopGeometry(),
    q: buildQueenGeometry(),
    k: buildKingGeometry(),
  };
}

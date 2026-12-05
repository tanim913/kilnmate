import * as THREE from 'three';
import type { PieceSymbol } from 'chess.js';

let latheSegments = 32;

function createLathe(points: Array<[number, number]>, segments = latheSegments): THREE.BufferGeometry {
  // Consecutive duplicates (where an arc starts on the previous point) would make zero-area faces.
  const vecs: THREE.Vector2[] = [];
  for (const [x, y] of points) {
    const prev = vecs[vecs.length - 1];
    if (!prev || Math.abs(prev.x - x) > 1e-5 || Math.abs(prev.y - y) > 1e-5) vecs.push(new THREE.Vector2(x, y));
  }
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

/**
 * Profile builder for the turned (lathe) pieces: straight runs, round beads and coves, and
 * cubic flares, sampled finely so the silhouette reads as turned wood or thrown porcelain.
 */
class Profile {
  readonly pts: Array<[number, number]> = [[0, 0]];

  private get last(): [number, number] {
    return this.pts[this.pts.length - 1];
  }

  to(x: number, y: number): this {
    this.pts.push([x, y]);
    return this;
  }

  /** Arc around (cx, cy) from a0 to a1 degrees (0 = outward, 90 = up). */
  arc(cx: number, cy: number, r: number, a0: number, a1: number, steps = 7): this {
    for (let i = 0; i <= steps; i++) {
      const a = THREE.MathUtils.degToRad(a0 + ((a1 - a0) * i) / steps);
      this.pts.push([Math.max(0, cx + Math.cos(a) * r), cy + Math.sin(a) * r]);
    }
    return this;
  }

  /** A round bead (half torus) standing out from radius x at height y. */
  bead(x: number, y: number, r: number): this {
    return this.to(x, y - r).arc(x, y, r, -90, 90);
  }

  /** Cubic curve from the last point. */
  bez(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number, steps = 10): this {
    const [x0, y0] = this.last;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      this.pts.push([
        u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
        u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y,
      ]);
    }
    return this;
  }

  /**
   * Shared Staunton foot: a rounded plinth, a cove, and a bead under the stem. Ends at
   * (stem radius, 0.2).
   */
  foot(R: number, stem: number): this {
    const b = R * 0.8;
    return this.to(R - 0.025, 0)
      .arc(R - 0.025, 0.025, 0.025, -90, 0, 4)
      .to(R, 0.05)
      .arc(R - 0.03, 0.05, 0.03, 0, 90, 5)
      .bez(R - 0.08, 0.085, b + 0.01, 0.095, b, 0.122, 6)
      .bead(b, 0.147, 0.025)
      .bez(b - 0.02, 0.178, stem + 0.02, 0.186, stem, 0.2, 5);
  }

  lathe(segments = latheSegments): THREE.BufferGeometry {
    return createLathe(this.pts, segments);
  }
}

/** A block standing on a ring between radii r0 and r1, spanning `arc` radians around `angle`. */
function ringBlock(r0: number, r1: number, angle: number, arc: number, y: number, h: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const a0 = angle - arc / 2;
  const a1 = angle + arc / 2;
  shape.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
  shape.absarc(0, 0, r1, a0, a1, false);
  shape.absarc(0, 0, r0, a1, a0, true);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 2,
    curveSegments: 6,
  });
  // Shape lies in XY and extrudes along +Z: stand it up so it extrudes along +Y.
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y + bevel, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildPawnGeometry(): THREE.BufferGeometry {
  const head = { y: 0.765, r: 0.15 };
  const start = -48;
  const p = new Profile()
    .foot(0.31, 0.2)
    .bez(0.15, 0.28, 0.1, 0.42, 0.095, 0.52)
    .to(0.15, 0.535)
    .bead(0.165, 0.56, 0.022)
    .to(0.12, 0.588)
    .to(Math.cos(THREE.MathUtils.degToRad(start)) * head.r, head.y + Math.sin(THREE.MathUtils.degToRad(start)) * head.r)
    .arc(0, head.y, head.r, start, 90, 14);
  return p.lathe();
}

function buildRookGeometry(): THREE.BufferGeometry {
  const body = new Profile()
    .foot(0.34, 0.25)
    .bez(0.24, 0.38, 0.2, 0.58, 0.2, 0.72)
    .to(0.205, 0.735)
    .bead(0.225, 0.76, 0.024)
    .to(0.2, 0.79)
    .bez(0.21, 0.83, 0.27, 0.84, 0.275, 0.88, 6)
    .to(0.275, 0.94)
    .arc(0.26, 0.94, 0.015, 0, 90, 3)
    .to(0.185, 0.955)
    .to(0.185, 0.9)
    .to(0, 0.9);
  const parts: THREE.BufferGeometry[] = [body.lathe()];
  // Six battlements on the parapet ring, curved to follow it.
  const n = 6;
  for (let i = 0; i < n; i++) {
    parts.push(ringBlock(0.19, 0.272, (i / n) * Math.PI * 2 + Math.PI / n, ((Math.PI * 2) / n) * 0.58, 0.945, 0.1, 0.012));
  }
  return mergeGeometries(parts);
}

function buildBishopGeometry(): THREE.BufferGeometry {
  const finial = { y: 1.255, r: 0.045 };
  const body = new Profile()
    .foot(0.33, 0.22)
    .bez(0.17, 0.3, 0.115, 0.5, 0.11, 0.66)
    .to(0.17, 0.675)
    .bead(0.185, 0.7, 0.024)
    .to(0.13, 0.728)
    .to(0.155, 0.742)
    .to(0.155, 0.752)
    .to(0.1, 0.77)
    // The mitre: a teardrop that swells and narrows to a point.
    .bez(0.16, 0.8, 0.2, 0.94, 0.135, 1.06, 12)
    .bez(0.1, 1.12, 0.05, 1.16, 0.035, 1.19, 6)
    .to(0.03, 1.205)
    .arc(0, finial.y, finial.r, -48, 90, 9);
  return body.lathe();
}

function buildKnightGeometry(): THREE.BufferGeometry {
  const pedestal = new Profile().foot(0.34, 0.25).to(0.255, 0.24).arc(0.245, 0.24, 0.012, 0, 90, 3).to(0, 0.252);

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
    bevelSegments: 6,
    curveSegments: 28,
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
    bevelSegments: 3,
    curveSegments: 18,
  });
  maneGeo.translate(0, 0, -0.03);
  maneGeo.rotateY(Math.PI * 0.5);
  maneGeo.computeVertexNormals();

  // Eyes on both cheeks and nostrils at the muzzle.
  const eyeL = new THREE.SphereGeometry(0.022, 12, 8);
  eyeL.translate(0.135, 0.93, 0.07);
  const eyeR = new THREE.SphereGeometry(0.022, 12, 8);
  eyeR.translate(-0.135, 0.93, 0.07);
  const noseL = new THREE.SphereGeometry(0.016, 10, 8);
  noseL.translate(0.07, 0.72, 0.305);
  const noseR = new THREE.SphereGeometry(0.016, 10, 8);
  noseR.translate(-0.07, 0.72, 0.305);

  return mergeGeometries([pedestal.lathe(), head, maneGeo, eyeL, eyeR, noseL, noseR]);
}

/** Collar shared by queen and king: a bead, a step, and a finer bead. */
function collar(p: Profile, y: number): Profile {
  return p
    .to(0.2, y)
    .bead(0.215, y + 0.025, 0.024)
    .to(0.14, y + 0.055)
    .bead(0.168, y + 0.072, 0.016)
    .to(0.125, y + 0.09);
}

function buildQueenGeometry(): THREE.BufferGeometry {
  const body = collar(new Profile().foot(0.36, 0.24).bez(0.21, 0.36, 0.13, 0.6, 0.12, 0.86), 0.865)
    // Crown: a flared cup with a rolled rim and a low dome inside.
    .bez(0.14, 1.06, 0.2, 1.15, 0.228, 1.22, 10)
    .arc(0.214, 1.226, 0.016, -20, 160, 5)
    .bez(0.17, 1.26, 0.12, 1.3, 0.05, 1.335, 6)
    .to(0.03, 1.35)
    .arc(0, 1.395, 0.05, -55, 90, 8);
  const parts: THREE.BufferGeometry[] = [body.lathe()];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const pearl = new THREE.SphereGeometry(0.036, 14, 10);
    pearl.translate(Math.cos(a) * 0.212, 1.262, Math.sin(a) * 0.212);
    parts.push(pearl);
  }
  return mergeGeometries(parts);
}

function buildKingGeometry(): THREE.BufferGeometry {
  const body = collar(new Profile().foot(0.38, 0.26).bez(0.23, 0.38, 0.14, 0.65, 0.13, 0.93), 0.935)
    .bez(0.15, 1.14, 0.21, 1.22, 0.228, 1.3, 10)
    .arc(0.214, 1.306, 0.016, -20, 160, 5)
    .bez(0.15, 1.34, 0.09, 1.39, 0.045, 1.41, 6)
    .to(0.045, 1.43)
    .to(0, 1.435);

  // A bevelled cross.
  const w = 0.036; // half bar width
  const shape = new THREE.Shape();
  const top = 0.24;
  const armY = 0.13;
  const armHalf = 0.1;
  shape.moveTo(-w, 0);
  shape.lineTo(w, 0);
  shape.lineTo(w, armY - w);
  shape.lineTo(armHalf, armY - w);
  shape.lineTo(armHalf, armY + w);
  shape.lineTo(w, armY + w);
  shape.lineTo(w, top);
  shape.lineTo(-w, top);
  shape.lineTo(-w, armY + w);
  shape.lineTo(-armHalf, armY + w);
  shape.lineTo(-armHalf, armY - w);
  shape.lineTo(-w, armY - w);
  shape.closePath();
  const thickness = 0.05;
  const cross = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 3,
  });
  cross.translate(0, 1.42, -thickness / 2);
  cross.computeVertexNormals();

  return mergeGeometries([body.lathe(), cross]);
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

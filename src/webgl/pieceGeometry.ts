import * as THREE from 'three';
import type { PieceSymbol } from 'chess.js';

let latheSegments = 32;

/**
 * Piece sculpts. All keep the Staunton cues that make a piece readable at a glance (pawn ball,
 * rook battlements, bishop mitre, horse head, queen coronet, king cross).
 *  - classic: turned porcelain, smooth.
 *  - faceted: the same silhouettes cut into flat facets, like carved stone.
 *  - modern: plainer geometric forms with the same cues.
 */
export type PieceStyle = 'classic' | 'faceted' | 'modern';
export const PIECE_STYLES: PieceStyle[] = ['classic', 'faceted', 'modern'];
let style: PieceStyle = 'classic';
const FACETS = 12;

/** Extrusion detail: fewer, flatter planes for the faceted sculpt. */
function extrudeDetail(curveSegments: number, bevelSegments: number): { curveSegments: number; bevelSegments: number } {
  return style === 'faceted'
    ? { curveSegments: Math.max(3, Math.round(curveSegments / 4)), bevelSegments: 1 }
    : { curveSegments, bevelSegments };
}

function ball(r: number, w: number, h: number): THREE.BufferGeometry {
  return style === 'faceted' ? new THREE.IcosahedronGeometry(r, 0) : new THREE.SphereGeometry(r, w, h);
}

/** Face normals instead of smooth ones: each facet catches the light on its own. */
function flatten(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  flat.deleteAttribute('normal');
  flat.computeVertexNormals();
  flat.computeBoundingSphere();
  return flat;
}

function createLathe(points: Array<[number, number]>, segments = latheSegments): THREE.BufferGeometry {
  if (style === 'faceted') segments = segments === BISHOP_SEGMENTS ? FACETS * 2 : FACETS;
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
    ...extrudeDetail(6, 2),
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

/**
 * The bishop's mitre cut, as on a turned Staunton bishop: a thin, sharp slit that enters high on
 * one side of the mitre and runs steeply down to about its middle, where it ends. It keeps a
 * bishop from reading as a pawn, from the side and from above. Vertices near the slanted cut
 * plane are pulled toward the axis in a narrow V, and the inside of the V is shaded dark.
 */
function carveMitreSlit(geo: THREE.BufferGeometry, o: { y: number; minY: number; maxY: number; halfWidth: number; depth: number }): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const shade = whiteColors(pos.count);
  // The cut plane leans 50° from horizontal: high on the -X side, falling toward the centre.
  const tilt = THREE.MathUtils.degToRad(50);
  const nx = Math.sin(tilt);
  const ny = Math.cos(tilt);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y < o.minY || v.y > o.maxY) continue;
    const r = Math.hypot(v.x, v.z);
    if (r < 1e-4) continue;
    const across = Math.abs(nx * v.x + ny * (v.y - o.y)) / o.halfWidth;
    if (across >= 1) continue;
    // Cut on the -X side only, ending a little past the centre line.
    const reach = THREE.MathUtils.smoothstep(-v.x / r, -0.18, 0.22);
    if (reach <= 0) continue;
    const vee = 1 - across; // sharp crease at the plane, opening to the surface
    const k = vee * reach * o.depth;
    pos.setXYZ(i, v.x * (1 - k), v.y, v.z * (1 - k));
    const c = 1 - 0.86 * Math.pow(vee * reach, 0.7);
    shade.setXYZ(i, c, c, c);
  }
  pos.needsUpdate = true;
  geo.setAttribute('color', shade);
  geo.computeVertexNormals();
  return geo;
}

/** Bishops are turned finer than the other pieces, so the thin slit keeps a clean edge. */
const BISHOP_SEGMENTS = 96;

/** A plain white vertex-colour attribute (no occlusion). */
function whiteColors(count: number): THREE.BufferAttribute {
  return new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3);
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
    .bez(0.16, 0.8, 0.2, 0.94, 0.135, 1.06, 70)
    .bez(0.1, 1.12, 0.05, 1.16, 0.035, 1.19, 24)
    .to(0.03, 1.205)
    .arc(0, finial.y, finial.r, -48, 90, 9);
  return carveMitreSlit(body.lathe(BISHOP_SEGMENTS), { y: 0.93, minY: 0.84, maxY: 1.2, halfWidth: 0.017, depth: 0.78 });
}

/**
 * How wide the horse is at a point of its side profile (x toward the tail, -x toward the muzzle),
 * as a share of its full width. A real knight is not a slab: the face narrows toward the muzzle,
 * the ear is thin, and the chest swells where it meets the pedestal.
 */
function knightWidth(x: number, y: number): number {
  const s = THREE.MathUtils.smoothstep;
  let w = 1;
  w *= 1 - 0.42 * s(-x, 0.0, 0.31) * s(y, 0.6, 0.74); // face tapers to the muzzle
  w *= 1 - 0.5 * s(y, 1.0, 1.13); // thin ear
  w *= 1 - 0.12 * s(y, 0.82, 1.0) * s(x, -0.05, 0.12); // the crest of the neck under the mane
  w *= 1 + 0.14 * (1 - s(y, 0.24, 0.46)); // full chest into the pedestal
  return w;
}

/** Pulls an extruded profile (centred on z = 0, not yet turned) into the knight's taper. */
function taperKnight(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) * knightWidth(pos.getX(i), pos.getY(i)));
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** A pair of features (eyes, nostrils, cheeks) set into both sides of the tapered head. */
function knightPair(make: () => THREE.BufferGeometry, x: number, y: number, halfWidth: number, inset: number): THREE.BufferGeometry[] {
  const z = halfWidth * knightWidth(x, y) - inset;
  return [1, -1].map((side) => {
    const g = make();
    g.translate(x, y, z * side);
    return g;
  });
}

function buildKnightGeometry(): THREE.BufferGeometry {
  const pedestal = new Profile().foot(0.34, 0.25).to(0.255, 0.24).arc(0.245, 0.24, 0.012, 0, 90, 3).to(0, 0.252);

  // Staunton horse in side profile (muzzle toward -X before turning): arched neck and crest,
  // a pricked ear, the forehead running down a long nose to a rounded muzzle, a clean jaw line
  // with the throat cut in behind it, and the chest swelling forward into the pedestal.
  const shape = new THREE.Shape();
  shape.moveTo(0.21, 0.22);
  shape.bezierCurveTo(0.26, 0.4, 0.25, 0.58, 0.2, 0.72); // back of the neck
  shape.bezierCurveTo(0.17, 0.84, 0.14, 0.96, 0.09, 1.05); // crest to the poll
  shape.lineTo(0.11, 1.2); // ear tip
  shape.bezierCurveTo(0.07, 1.17, 0.03, 1.12, 0.0, 1.1); // front of the ear
  shape.bezierCurveTo(-0.08, 1.07, -0.15, 1.0, -0.2, 0.93); // forehead
  shape.bezierCurveTo(-0.25, 0.87, -0.3, 0.8, -0.32, 0.74); // nose
  shape.bezierCurveTo(-0.335, 0.7, -0.31, 0.665, -0.27, 0.66); // muzzle and chin
  shape.bezierCurveTo(-0.2, 0.655, -0.08, 0.65, -0.03, 0.665); // under the jaw
  shape.bezierCurveTo(0.03, 0.68, 0.03, 0.6, -0.04, 0.55); // round of the jaw into the throat
  shape.bezierCurveTo(-0.12, 0.5, -0.17, 0.42, -0.17, 0.34); // chest
  shape.bezierCurveTo(-0.17, 0.28, -0.2, 0.25, -0.2, 0.22);
  shape.closePath();

  // A thin core with deep, rounded bevels: the sides are pillowed, not a flat slab.
  const core = 0.1;
  const round = 0.085;
  const head = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: true,
    bevelThickness: round,
    bevelSize: 0.048,
    ...extrudeDetail(30, 8),
  });
  head.translate(0, 0, -core / 2);
  taperKnight(head);
  const half = core / 2 + round;

  // Mane: a ridge proud of the crest, following the same taper.
  const mane = new THREE.Shape();
  // Standing proud of the back of the neck, so it reads as a crest in profile.
  mane.moveTo(0.25, 0.4);
  mane.bezierCurveTo(0.31, 0.58, 0.27, 0.84, 0.14, 1.06);
  mane.lineTo(0.09, 1.02);
  mane.bezierCurveTo(0.2, 0.82, 0.23, 0.6, 0.19, 0.42);
  mane.closePath();
  const maneGeo = new THREE.ExtrudeGeometry(mane, {
    depth: 0.05,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.022,
    ...extrudeDetail(18, 4),
  });
  maneGeo.translate(0, 0, -0.025);
  taperKnight(maneGeo);

  const parts: THREE.BufferGeometry[] = [
    head,
    maneGeo,
    // A low swell for the jaw muscle, almond eyes under the brow, flared nostrils.
    ...knightPair(() => {
      const g = ball(1, 24, 16);
      g.scale(0.1, 0.075, 0.024);
      return g;
    }, -0.03, 0.75, half, 0.016),
    ...knightPair(() => {
      const g = ball(1, 14, 10);
      g.scale(0.03, 0.02, 0.018);
      return g;
    }, -0.1, 0.95, half, 0.01),
    ...knightPair(() => ball(0.018, 12, 8), -0.29, 0.735, half, 0.01),
  ];
  const horse = mergeGeometries(parts);
  horse.rotateY(Math.PI * 0.5);
  return mergeGeometries([pedestal.lathe(), horse]);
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
    const pearl = ball(0.036, 14, 10);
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
    bevelSegments: extrudeDetail(12, 3).bevelSegments,
  });
  cross.translate(0, 1.42, -thickness / 2);
  cross.computeVertexNormals();

  return mergeGeometries([body.lathe(), cross]);
}

export type PieceGeometryMap = Record<PieceSymbol, THREE.BufferGeometry>;

// ------------------------------------------------------------------ modern sculpt

/** A plain disc foot with softened edges. Ends at (stem radius, 0.11). */
function modernFoot(p: Profile, R: number, stem: number): Profile {
  return p
    .to(R - 0.02, 0)
    .arc(R - 0.02, 0.02, 0.02, -90, 0, 4)
    .to(R, 0.07)
    .arc(R - 0.025, 0.07, 0.025, 0, 90, 5)
    .to(stem + 0.03, 0.095)
    .to(stem, 0.11);
}

/** A crisp ring: a step out to `r` and back in to `inner`, `h` tall. */
function band(p: Profile, y: number, r: number, inner: number, h = 0.03): Profile {
  return p.to(r, y).to(r, y + h).to(inner, y + h + 0.012);
}

function buildModernPawn(): THREE.BufferGeometry {
  const head = { y: 0.69, r: 0.135 };
  const start = -50;
  const p = modernFoot(new Profile(), 0.29, 0.15).to(0.095, 0.5);
  band(p, 0.5, 0.15, 0.09, 0.025)
    .to(Math.cos(THREE.MathUtils.degToRad(start)) * head.r, head.y + Math.sin(THREE.MathUtils.degToRad(start)) * head.r)
    .arc(0, head.y, head.r, start, 90, 14);
  return p.lathe();
}

function buildModernRook(): THREE.BufferGeometry {
  const body = modernFoot(new Profile(), 0.33, 0.24).to(0.215, 0.78).to(0.27, 0.8).to(0.27, 0.93).to(0.17, 0.93).to(0.17, 0.88).to(0, 0.88);
  const parts: THREE.BufferGeometry[] = [body.lathe()];
  const n = 4;
  for (let i = 0; i < n; i++) {
    parts.push(ringBlock(0.175, 0.27, (i / n) * Math.PI * 2 + Math.PI / n, ((Math.PI * 2) / n) * 0.62, 0.925, 0.12, 0.01));
  }
  return mergeGeometries(parts);
}

function buildModernBishop(): THREE.BufferGeometry {
  const finial = { y: 1.2, r: 0.045 };
  const p = modernFoot(new Profile(), 0.31, 0.2).to(0.09, 0.66);
  band(p, 0.66, 0.155, 0.085)
    // The mitre: a clean teardrop rising to a point.
    .bez(0.17, 0.78, 0.2, 0.95, 0.12, 1.08, 70)
    .bez(0.08, 1.12, 0.045, 1.14, 0.03, 1.155, 24)
    .arc(0, finial.y, finial.r, -48, 90, 9);
  return carveMitreSlit(p.lathe(BISHOP_SEGMENTS), { y: 0.9, minY: 0.8, maxY: 1.16, halfWidth: 0.018, depth: 0.78 });
}

function buildModernKnight(): THREE.BufferGeometry {
  const pedestal = modernFoot(new Profile(), 0.33, 0.25).to(0.25, 0.2).to(0, 0.2);
  // The same horse cut in broad planes: straight neck, square muzzle, one ear, chamfered edges.
  const shape = new THREE.Shape();
  shape.moveTo(0.21, 0.18);
  shape.lineTo(0.23, 0.6); // back of the neck
  shape.lineTo(0.1, 1.04); // crest
  shape.lineTo(0.12, 1.19); // ear
  shape.lineTo(0.0, 1.1);
  shape.lineTo(-0.18, 0.96); // forehead
  shape.lineTo(-0.32, 0.75); // nose
  shape.lineTo(-0.3, 0.66); // muzzle
  shape.lineTo(-0.03, 0.66); // jaw
  shape.lineTo(0.0, 0.6);
  shape.lineTo(-0.16, 0.42); // throat to chest
  shape.lineTo(-0.2, 0.18);
  shape.closePath();
  const core = 0.15;
  const chamfer = 0.06;
  const head = new THREE.ExtrudeGeometry(shape, { depth: core, bevelEnabled: true, bevelThickness: chamfer, bevelSize: 0.035, bevelSegments: 1, curveSegments: 4 });
  head.translate(0, 0, -core / 2);
  taperKnight(head);
  const half = core / 2 + chamfer;
  // A flat mane fin along the back of the neck.
  const fin = new THREE.Shape();
  fin.moveTo(0.22, 0.42);
  fin.lineTo(0.25, 0.6);
  fin.lineTo(0.12, 1.0);
  fin.lineTo(0.08, 0.98);
  fin.lineTo(0.19, 0.6);
  fin.lineTo(0.17, 0.42);
  fin.closePath();
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 1 });
  finGeo.translate(0, 0, -0.025);
  taperKnight(finGeo);
  const horse = mergeGeometries([
    head,
    finGeo,
    ...knightPair(() => ball(0.022, 8, 6), -0.1, 0.94, half, 0.012),
    ...knightPair(() => ball(0.017, 8, 6), -0.285, 0.73, half, 0.01),
  ]);
  horse.rotateY(Math.PI * 0.5);
  return mergeGeometries([pedestal.lathe(), horse]);
}

function buildModernQueen(): THREE.BufferGeometry {
  const p = modernFoot(new Profile(), 0.34, 0.22).to(0.11, 0.86);
  band(p, 0.86, 0.19, 0.12)
    .to(0.225, 1.19)
    .to(0.225, 1.215)
    .to(0.12, 1.25)
    .to(0.04, 1.3)
    .arc(0, 1.345, 0.055, -55, 90, 8);
  const parts: THREE.BufferGeometry[] = [p.lathe()];
  // Coronet: points standing round the rim.
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const tip = new THREE.ConeGeometry(0.032, 0.1, style === 'faceted' ? 4 : 10);
    tip.translate(Math.cos(a) * 0.205, 1.26, Math.sin(a) * 0.205);
    parts.push(tip);
  }
  return mergeGeometries(parts);
}

function buildModernKing(): THREE.BufferGeometry {
  const p = modernFoot(new Profile(), 0.36, 0.24).to(0.12, 0.93);
  band(p, 0.93, 0.2, 0.13)
    .to(0.225, 1.26)
    .to(0.225, 1.29)
    .to(0.05, 1.34)
    .to(0, 1.34);
  // A plain cross of square bars.
  const vert = new THREE.BoxGeometry(0.07, 0.25, 0.06);
  vert.translate(0, 1.33 + 0.125, 0);
  const arm = new THREE.BoxGeometry(0.2, 0.065, 0.06);
  arm.translate(0, 1.47, 0);
  return mergeGeometries([p.lathe(), vert, arm]);
}

export function createPieceGeometries(segments = 32, pieceStyle: PieceStyle = 'classic'): PieceGeometryMap {
  latheSegments = segments;
  style = pieceStyle;
  const map: PieceGeometryMap =
    pieceStyle === 'modern'
      ? {
          p: buildModernPawn(),
          r: buildModernRook(),
          n: buildModernKnight(),
          b: buildModernBishop(),
          q: buildModernQueen(),
          k: buildModernKing(),
        }
      : {
          p: buildPawnGeometry(),
          r: buildRookGeometry(),
          n: buildKnightGeometry(),
          b: buildBishopGeometry(),
          q: buildQueenGeometry(),
          k: buildKingGeometry(),
        };
  for (const k of Object.keys(map) as PieceSymbol[]) {
    // The piece glaze reads vertex colours (carved occlusion), so every sculpt needs them.
    if (!map[k].attributes.color) map[k].setAttribute('color', whiteColors(map[k].attributes.position.count));
    if (pieceStyle === 'faceted') map[k] = flatten(map[k]);
  }
  style = 'classic';
  return map;
}

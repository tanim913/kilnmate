import * as THREE from 'three';
import type { Square } from 'chess.js';
import { squareToCoords } from '../chess/engine';

export interface BoardArrow {
  from: Square;
  to: Square;
  color: string;
  opacity?: number;
  /** Relative width multiplier (engine alternative lines are thinner). */
  width?: number;
}

const TILE = 1.0;
const OFFSET = 3.5;

function sq2d(square: Square): THREE.Vector2 {
  const { file, rank } = squareToCoords(square);
  return new THREE.Vector2(file * TILE - OFFSET, (7 - rank) * TILE - OFFSET);
}

/**
 * Builds a single mitred outline for a polyline arrow so transparent arrows never double-blend at
 * joints. Knight moves become L-shaped (long leg first), everything else straight.
 */
function arrowShape(from: Square, to: Square, widthMul: number): THREE.Shape {
  const a = sq2d(from);
  const b = sq2d(to);
  const pts: THREE.Vector2[] = [a];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const isKnight = (Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1);
  if (isKnight) {
    pts.push(Math.abs(dx) > Math.abs(dy) ? new THREE.Vector2(b.x, a.y) : new THREE.Vector2(a.x, b.y));
  }
  pts.push(b);

  const half = 0.085 * widthMul;
  const headHalf = 0.22 * widthMul;
  const headLen = 0.36 * Math.min(1.2, widthMul + 0.1);
  const startInset = isKnight ? 0.0 : 0.22;

  // Shorten start and leave room for the head at the end.
  const first = pts[1].clone().sub(pts[0]).normalize();
  pts[0] = pts[0].clone().addScaledVector(first, startInset);
  const lastDir = pts[pts.length - 1].clone().sub(pts[pts.length - 2]).normalize();
  const tip = pts[pts.length - 1].clone().addScaledVector(lastDir, -0.12);
  const headBase = tip.clone().addScaledVector(lastDir, -headLen);
  pts[pts.length - 1] = headBase;

  const normals: THREE.Vector2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pts[i + 1].clone().sub(pts[i]).normalize();
    normals.push(new THREE.Vector2(-d.y, d.x));
  }
  const left: THREE.Vector2[] = [];
  const right: THREE.Vector2[] = [];
  for (let i = 0; i < pts.length; i++) {
    let off: THREE.Vector2;
    if (i === 0) off = normals[0].clone().multiplyScalar(half);
    else if (i === pts.length - 1) off = normals[normals.length - 1].clone().multiplyScalar(half);
    else {
      const m = normals[i - 1].clone().add(normals[i]).normalize();
      off = m.multiplyScalar(half / Math.max(0.3, m.dot(normals[i])));
    }
    left.push(pts[i].clone().add(off));
    right.push(pts[i].clone().sub(off));
  }
  const n = normals[normals.length - 1];
  const shape = new THREE.Shape();
  shape.moveTo(left[0].x, left[0].y);
  for (let i = 1; i < left.length; i++) shape.lineTo(left[i].x, left[i].y);
  shape.lineTo(headBase.x + n.x * headHalf, headBase.y + n.y * headHalf);
  shape.lineTo(tip.x, tip.y);
  shape.lineTo(headBase.x - n.x * headHalf, headBase.y - n.y * headHalf);
  for (let i = right.length - 1; i >= 0; i--) shape.lineTo(right[i].x, right[i].y);
  shape.closePath();
  return shape;
}

export class ArrowLayer {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<string, THREE.Mesh>();

  constructor(y: number) {
    this.group.position.y = y;
    this.group.renderOrder = 4;
  }

  private key(a: BoardArrow): string {
    return `${a.from}${a.to}|${a.color}|${a.opacity ?? 0.82}|${a.width ?? 1}`;
  }

  set(arrows: BoardArrow[]): void {
    const wanted = new Map(arrows.map((a) => [this.key(a), a]));
    for (const [k, mesh] of this.meshes) {
      if (!wanted.has(k)) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        this.meshes.delete(k);
      }
    }
    for (const [k, a] of wanted) {
      if (this.meshes.has(k) || a.from === a.to) continue;
      const geo = new THREE.ShapeGeometry(arrowShape(a.from, a.to, a.width ?? 1));
      geo.rotateX(Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(a.color),
        transparent: true,
        opacity: a.opacity ?? 0.82,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.meshes.set(k, mesh);
    }
  }
}

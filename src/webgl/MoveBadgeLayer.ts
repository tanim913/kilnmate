import * as THREE from 'three';
import type { Square } from 'chess.js';

/** One move-class badge: the review's verdict on the move that landed on `square`. */
export interface MoveBadge {
  square: Square;
  /** Class colour (MOVE_CLASS_META). */
  color: string;
  /** Notation mark ("!!", "?!") drawn as text, or an icon drawn from lucide path data. */
  symbol: string;
  icon?: ReadonlyArray<readonly [string, Record<string, string | number | undefined>]>;
}

const RADIUS = 0.27;
const THICK = 0.085;
const POP_TIME = 0.38;
/** Wait for the piece to finish sliding before the coin pops up. */
const POP_DELAY = 0.16;
const GLYPH = '#0d121d';

function shade(hex: string, k: number): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(k);
}

/** Overshoots a little, like a coin flicked onto its edge. */
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function drawFace(b: MoveBadge): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const mid = size / 2;
  // Glazed face: the class colour, lighter at the top like the ceramic pieces.
  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, `#${shade(b.color, 1.18).getHexString()}`);
  g.addColorStop(0.55, b.color);
  g.addColorStop(1, `#${shade(b.color, 0.82).getHexString()}`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(mid, mid, mid, 0, Math.PI * 2);
  ctx.fill();
  // Thin inner ring, as on the HUD badges' rim.
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(mid, mid, mid - 14, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = GLYPH;
  ctx.strokeStyle = GLYPH;
  if (b.icon) {
    // Lucide icons live in a 24×24 box with 2px round strokes.
    const scale = 6.2;
    ctx.save();
    ctx.translate(mid - 12 * scale, mid - 12 * scale);
    ctx.scale(scale, scale);
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [tag, a] of b.icon) {
      if (tag === 'path' && a.d) ctx.stroke(new Path2D(String(a.d)));
      else if (tag === 'circle') {
        ctx.beginPath();
        ctx.arc(Number(a.cx), Number(a.cy), Number(a.r), 0, Math.PI * 2);
        ctx.stroke();
      } else if (tag === 'line') {
        ctx.beginPath();
        ctx.moveTo(Number(a.x1), Number(a.y1));
        ctx.lineTo(Number(a.x2), Number(a.y2));
        ctx.stroke();
      }
    }
    ctx.restore();
  } else {
    const fs = b.symbol.length > 1 ? 150 : 176;
    ctx.font = `800 ${fs}px "Hanken Grotesk", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Tight pairs ("!!", "?!") as on the HUD badges.
    const spacing = b.symbol.length > 1 ? -fs * 0.07 : 0;
    const chars = [...b.symbol];
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const total = widths.reduce((s, w) => s + w, 0) + spacing * (chars.length - 1);
    let x = mid - total / 2;
    chars.forEach((ch, i) => {
      ctx.fillText(ch, x + widths[i] / 2, mid + fs * 0.04);
      x += widths[i] + spacing;
    });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * A ceramic coin that floats above the piece that just moved and shows the review's verdict
 * (brilliant, blunder…). It always turns its face to the camera, sways a little so its rim reads
 * as solid, and bobs gently.
 */
export class MoveBadgeLayer {
  readonly group = new THREE.Group();
  private readonly coin = new THREE.Group();
  private readonly faceMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true });
  private readonly rimMat = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.15 });
  private readonly textures = new Map<string, THREE.CanvasTexture>();
  private badge: MoveBadge | null = null;
  private age = 0;
  private readonly local = new THREE.Vector3();

  constructor() {
    const rimGeo = new THREE.CylinderGeometry(RADIUS, RADIUS, THICK, 48, 1, false);
    rimGeo.rotateX(Math.PI / 2); // axis along +Z: the caps face the camera and away from it
    const rim = new THREE.Mesh(rimGeo, this.rimMat);
    const faceGeo = new THREE.CircleGeometry(RADIUS * 0.985, 48);
    const front = new THREE.Mesh(faceGeo, this.faceMat);
    front.position.z = THICK / 2 + 0.001;
    const back = new THREE.Mesh(faceGeo, this.faceMat);
    back.position.z = -THICK / 2 - 0.001;
    back.rotation.y = Math.PI;
    // Rendered after the pieces and never hidden behind the one it sits on.
    for (const m of [rim, front, back]) {
      m.renderOrder = 5;
      m.castShadow = false;
      m.receiveShadow = false;
    }
    this.coin.add(rim, front, back);
    this.group.add(this.coin);
    this.group.visible = false;
  }

  get square(): Square | null {
    return this.badge?.square ?? null;
  }

  set(badge: MoveBadge | null): void {
    const same =
      badge && this.badge && badge.square === this.badge.square && badge.color === this.badge.color && badge.symbol === this.badge.symbol;
    this.badge = badge;
    if (!badge) {
      this.group.visible = false;
      return;
    }
    if (same) return;
    const key = `${badge.color}|${badge.symbol}|${badge.icon ? 'i' : 't'}`;
    let tex = this.textures.get(key);
    if (!tex) {
      tex = drawFace(badge);
      this.textures.set(key, tex);
    }
    this.faceMat.map = tex;
    this.faceMat.needsUpdate = true;
    this.rimMat.color.copy(shade(badge.color, 0.72));
    this.rimMat.emissive.copy(shade(badge.color, 0.18));
    this.age = 0;
    this.group.visible = true;
  }

  /**
   * Moves the coin to the top of the piece on its square. `anchor` is the piece's head (world),
   * or null when no piece is there yet. Returns true while it is popping in.
   */
  update(dt: number, elapsed: number, camera: THREE.Camera, anchor: THREE.Vector3 | null): boolean {
    if (!this.badge || !anchor) {
      this.group.visible = false;
      return false;
    }
    this.group.visible = true;
    this.age += dt;
    this.group.position.copy(anchor);
    this.group.quaternion.copy(camera.quaternion);
    // Up and to the right of the piece's head on screen, like chess.com's corner badge.
    this.local.set(0.3, 0.24 + Math.sin(elapsed * 2.1) * 0.025, 0);
    this.coin.position.copy(this.local);
    this.coin.rotation.y = Math.sin(elapsed * 1.3) * 0.32;
    const t = Math.min(1, Math.max(0, (this.age - POP_DELAY) / POP_TIME));
    const s = t <= 0 ? 0.001 : easeOutBack(t);
    this.coin.scale.setScalar(s);
    return t < 1;
  }

  dispose(): void {
    for (const t of this.textures.values()) t.dispose();
    this.faceMat.dispose();
    this.rimMat.dispose();
    this.coin.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

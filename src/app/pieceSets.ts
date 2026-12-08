import type { PieceStyle } from '../webgl/pieceGeometry';

/**
 * Piece glaze pairs. 'atmosphere' keeps each atmosphere's own pair; the others hold across every
 * board, and `pieceColors` lifts or deepens a glaze when a board would swallow it.
 */
export interface PieceSet {
  id: string;
  name: string;
  /** Pale glaze. Kept at or below the luminance of #c2ccd8 (DESIGN.md, Readable Glaze Rule). */
  white: string;
  black: string;
}

export const PIECE_SETS: PieceSet[] = [
  { id: 'porcelain', name: 'Porcelain & Basalt', white: '#c2ccd8', black: '#1c2028' },
  { id: 'ivory', name: 'Ivory & Walnut', white: '#cdbf9f', black: '#3a2618' },
  { id: 'celadon', name: 'Celadon & Iron', white: '#a9c5b4', black: '#2b2826' },
  { id: 'bone', name: 'Bone & Oxblood', white: '#c9c1b2', black: '#3e1316' },
  { id: 'amber', name: 'Amber & Smoke', white: '#cf9f5c', black: '#34383f' },
];

export const PIECE_STYLE_NAMES: Record<PieceStyle, { name: string; hint: string }> = {
  classic: { name: 'Classic', hint: 'Turned porcelain Staunton' },
  faceted: { name: 'Faceted', hint: 'The same shapes cut in stone' },
  modern: { name: 'Modern', hint: 'Plain forms, same cues' },
};

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function parse(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

function hex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG relative luminance. */
export function luminance(color: string): number {
  const [r, g, b] = parse(color).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Pale glaze needs this much separation from the light squares; dark glaze from the dark ones. */
export const MIN_PIECE_CONTRAST = 1.6;

/**
 * Mixes `color` toward white (lighten) or black until it stands `min` apart from `square`.
 * Keeps the hue; gives up at pure white or black.
 */
export function separate(color: string, square: string, lighten: boolean, min = MIN_PIECE_CONTRAST): string {
  if (contrast(color, square) >= min) return color;
  const base = parse(color);
  const target = lighten ? 255 : 0;
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const mixed = base.map((v) => v + (target - v) * t) as [number, number, number];
    const out = hex(mixed);
    if (contrast(out, square) >= min) return out;
  }
  return hex([target, target, target]);
}

/**
 * The glaze pair to draw on a board. White pieces stand on the light squares as often as not, so
 * they must separate from them; black pieces from the dark squares. A pair that already separates
 * is returned untouched, and on the dark atmospheres (near-black dark squares) the black glaze
 * relies on the rim light instead, as it always has.
 */
export function pieceColors(
  set: PieceSet | null,
  board: { lightSquare: string; darkSquare: string; whitePiece: string; blackPiece: string },
): { white: string; black: string } {
  const white = set?.white ?? board.whitePiece;
  const black = set?.black ?? board.blackPiece;
  return {
    white: separate(white, board.lightSquare, luminance(white) >= luminance(board.lightSquare)),
    black: luminance(board.darkSquare) > 0.05 ? separate(black, board.darkSquare, false) : black,
  };
}

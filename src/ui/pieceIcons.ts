import type { PieceSymbol } from 'chess.js';

export const PIECE_MATERIAL_WEIGHT: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export const PIECE_PATHS: Record<PieceSymbol, string> = {
  k: 'M11 2.8h2v1.6h1.6v2H13v1.4c2.7.6 4.4 2.6 4.4 5 0 1.6-.8 2.9-2 3.9H8.6c-1.2-1-2-2.3-2-3.9 0-2.4 1.7-4.4 4.4-5V6.4H9.4v-2H11V2.8Zm-4.2 14.7h10.4v2.2H6.8v-2.2Z',
  p: 'M12 4.5a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2Zm-1.5 6.2c-.8 2.2-1.8 4-3.3 5.5h9.6c-1.5-1.5-2.5-3.3-3.3-5.5h-3Zm-4.3 6.8h11.6v2.2H6.2v-2.2Z',
  r: 'M6.5 4.2h2.2v2.1h2.2V4.2h2.2v2.1h2.2V4.2h2.2v4.3l-1.5 1.4v5.7l1.7 1.8v2.3H6.3v-2.3l1.7-1.8V9.9L6.5 8.5V4.2Z',
  n: 'M16.2 19.7H6.8v-2.2l1.8-1.5c.3-2.5.1-4.3-.9-5.8L6 9.3l1.4-3.7 2.8-1.5 1.2 1.2 1.7-.9c2.8.8 4.4 3.4 4.2 7.5l-1.1 5.6v2.2Zm-6-10.3a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8Z',
  b: 'M12 3.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Zm0 3.2c-2.5 2-3.7 4.4-3.2 7l1.6 2h3.2l1.6-2c.5-2.6-.7-5-3.2-7Zm-.2 2.4 2.2 2.2-1 1-2.2-2.2 1-1Zm-5.1 8.5h10.6v2.2H6.7v-2.2Z',
  q: 'M5.2 7.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Zm3.4-2.1a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Zm3.4-.9a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Zm3.4.9a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Zm3.4 2.1a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4ZM6.2 10.6l2.1 5.6h7.4l2.1-5.6-2.8 2.4-3-4-3 4-2.8-2.4Zm.6 6.9h10.4v2.2H6.8v-2.2Z',
};

export function createDeadPieceSvg(piece: PieceSymbol, capturedColor: 'w' | 'b'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('dead-piece-icon', capturedColor === 'w' ? 'is-white-piece' : 'is-black-piece');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', PIECE_PATHS[piece]);
  svg.appendChild(path);
  return svg;
}

export function sortCapturedPieces(pieces: PieceSymbol[]): PieceSymbol[] {
  return [...pieces].sort((a, b) => PIECE_MATERIAL_WEIGHT[b] - PIECE_MATERIAL_WEIGHT[a]);
}

export function sumMaterial(pieces: PieceSymbol[]): number {
  return pieces.reduce((acc, p) => acc + PIECE_MATERIAL_WEIGHT[p], 0);
}

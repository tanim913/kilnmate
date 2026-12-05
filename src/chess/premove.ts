import type { Color, PieceSymbol, Square } from 'chess.js';
import type { BoardPiece } from './engine';

/** A move queued while the opponent is to move. Several can be queued in a row. */
export interface Premove {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
}

/** Longest premove queue (chess.com allows a long chain; ten is plenty for any real line). */
export const MAX_PREMOVES = 10;

const FILES = 'abcdefgh';

function sq(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${FILES[file]}${rank + 1}` as Square;
}

function coords(square: Square): { file: number; rank: number } {
  return { file: FILES.indexOf(square[0]), rank: Number(square[1]) - 1 };
}

/**
 * The board as the player will see it once their queued premoves have been played: each premove
 * moves its piece (with the rook on castling, and a queen or the chosen piece on promotion). The
 * opponent's replies are unknown, so nothing else changes.
 */
export function applyPremoves(pieces: readonly BoardPiece[], premoves: readonly Premove[]): BoardPiece[] {
  const board = new Map<Square, BoardPiece>();
  for (const p of pieces) board.set(p.square, { ...p });
  for (const pm of premoves) {
    const piece = board.get(pm.from);
    if (!piece) break;
    board.delete(pm.from);
    const a = coords(pm.from);
    const b = coords(pm.to);
    if (piece.type === 'k' && Math.abs(b.file - a.file) === 2) {
      const rookFrom = sq(b.file > a.file ? 7 : 0, a.rank)!;
      const rookTo = sq(b.file > a.file ? 5 : 3, a.rank)!;
      const rook = board.get(rookFrom);
      if (rook && rook.type === 'r' && rook.color === piece.color) {
        board.delete(rookFrom);
        board.set(rookTo, { ...rook, square: rookTo });
      }
    }
    const lastRank = piece.color === 'w' ? 7 : 0;
    const type = piece.type === 'p' && b.rank === lastRank ? (pm.promotion ?? 'q') : piece.type;
    board.set(pm.to, { square: pm.to, type, color: piece.color });
  }
  return [...board.values()];
}

/**
 * Castling rights still usable by a premove: the right must exist in the real position, and the
 * king and rook must still stand on their home squares on the premove board.
 */
export function premoveCastling(liveCastling: string, board: readonly BoardPiece[], premoves: readonly Premove[]): string {
  const at = new Map(board.map((p) => [p.square, p] as const));
  const moved = new Set(premoves.map((p) => p.from));
  const ok = (color: Color, kingSq: Square, rookSq: Square) => {
    const k = at.get(kingSq);
    const r = at.get(rookSq);
    return (
      !moved.has(kingSq) && !moved.has(rookSq) &&
      k?.type === 'k' && k.color === color && r?.type === 'r' && r.color === color
    );
  };
  let out = '';
  if (liveCastling.includes('K') && ok('w', 'e1', 'h1')) out += 'K';
  if (liveCastling.includes('Q') && ok('w', 'e1', 'a1')) out += 'Q';
  if (liveCastling.includes('k') && ok('b', 'e8', 'h8')) out += 'k';
  if (liveCastling.includes('q') && ok('b', 'e8', 'a8')) out += 'q';
  return out;
}

/**
 * Squares a piece may premove to. The opponent moves first, so their pieces may be gone or
 * somewhere else by then: lines run through the opponent's pieces, and pawns may premove a capture
 * onto any diagonal. Only the player's own pieces block, because they stay put. Whether the move
 * is really legal is checked when it is played; an illegal premove cancels the whole queue.
 */
export function premoveTargets(board: readonly BoardPiece[], from: Square, castling = ''): Square[] {
  const at = new Map(board.map((p) => [p.square, p] as const));
  const piece = at.get(from);
  if (!piece) return [];
  const own = (s: Square) => at.get(s)?.color === piece.color;
  const { file, rank } = coords(from);
  const out: Square[] = [];
  const add = (s: Square | null) => {
    if (s && !own(s)) out.push(s);
  };
  const ray = (df: number, dr: number) => {
    for (let i = 1; i < 8; i++) {
      const s = sq(file + df * i, rank + dr * i);
      if (!s || own(s)) return;
      out.push(s);
    }
  };

  switch (piece.type) {
    case 'p': {
      const dir = piece.color === 'w' ? 1 : -1;
      const one = sq(file, rank + dir);
      if (one && !own(one)) {
        out.push(one);
        const startRank = piece.color === 'w' ? 1 : 6;
        const two = sq(file, rank + 2 * dir);
        if (rank === startRank && two && !own(two)) out.push(two);
      }
      add(sq(file - 1, rank + dir));
      add(sq(file + 1, rank + dir));
      break;
    }
    case 'n':
      for (const [df, dr] of [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]) add(sq(file + df, rank + dr));
      break;
    case 'b':
      for (const [df, dr] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) ray(df, dr);
      break;
    case 'r':
      for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) ray(df, dr);
      break;
    case 'q':
      for (const [df, dr] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]) ray(df, dr);
      break;
    case 'k': {
      for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) if (df || dr) add(sq(file + df, rank + dr));
      const home = piece.color === 'w' ? 'e1' : 'e8';
      if (from === home) {
        const r = piece.color === 'w' ? '1' : '8';
        const clear = (files: string) => [...files].every((f) => !at.has(`${f}${r}` as Square));
        if (castling.includes(piece.color === 'w' ? 'K' : 'k') && clear('fg')) out.push(`g${r}` as Square);
        if (castling.includes(piece.color === 'w' ? 'Q' : 'q') && clear('bcd')) out.push(`c${r}` as Square);
      }
      break;
    }
  }
  return Array.from(new Set(out));
}

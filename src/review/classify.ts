import { Chess, type PieceSymbol } from 'chess.js';
import { winPercent } from './accuracy';

export type MoveClass =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder'
  | 'forced';

export const MOVE_CLASS_META: Record<MoveClass, { label: string; symbol: string; color: string; rank: number }> = {
  brilliant: { label: 'Brilliant', symbol: '!!', color: '#3fc7c0', rank: 0 },
  great: { label: 'Great', symbol: '!', color: '#6b9cf0', rank: 1 },
  best: { label: 'Best', symbol: '★', color: '#8fbf5a', rank: 2 },
  excellent: { label: 'Excellent', symbol: '✓', color: '#8fbf5a', rank: 3 },
  good: { label: 'Good', symbol: '✓', color: '#9bb08a', rank: 4 },
  book: { label: 'Book', symbol: '⌘', color: '#b59a7a', rank: 5 },
  forced: { label: 'Forced', symbol: '→', color: '#98abc4', rank: 6 },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: '#e8c14c', rank: 7 },
  mistake: { label: 'Mistake', symbol: '?', color: '#f09c38', rank: 8 },
  miss: { label: 'Miss', symbol: '×', color: '#e5795c', rank: 9 },
  blunder: { label: 'Blunder', symbol: '??', color: '#e25343', rank: 10 },
};

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export interface PlyEval {
  /** White-POV centipawns of the best line in this position (mate mapped to ±100000). */
  cp: number;
  /** Engine best move (UCI) in this position. */
  best: string | null;
  /** White-POV cp of the 2nd best line, if any. */
  secondCp?: number;
  /** Principal variation from this position (UCI). */
  pv: string[];
  /** Mate in N for the side to move (+) or against (-), if a mate score. */
  mate?: number;
}

export interface ClassifyInput {
  fenBefore: string;
  played: string; // UCI
  before: PlyEval; // eval of position before the move
  after: PlyEval; // eval of position after the move
  isBook: boolean;
  legalMoveCount: number;
  /** Win% loss of the opponent's previous move (for "Miss"). */
  prevOpponentLoss?: number;
}

export interface ClassifyOutput {
  cls: MoveClass;
  winBefore: number; // mover POV
  winAfter: number; // mover POV
  loss: number;
}

function materialOf(chess: Chess, color: 'w' | 'b'): number {
  let sum = 0;
  for (const row of chess.board()) for (const c of row) if (c && c.color === color) sum += VALUE[c.type];
  return sum;
}

/**
 * Detects a genuine sacrifice: after the played move and the engine's best two-ply reply sequence,
 * the mover is down ≥2 points of material relative to before the move, yet the move holds the eval.
 */
export function isSacrifice(fenBefore: string, played: string, afterPv: string[]): boolean {
  const chess = new Chess(fenBefore);
  const mover = chess.turn();
  const opp = mover === 'w' ? 'b' : 'w';
  const before = materialOf(chess, mover) - materialOf(chess, opp);
  try {
    const m = chess.move({ from: played.slice(0, 2), to: played.slice(2, 4), promotion: played[4] || 'q' });
    if (m.piece === 'p' && !m.promotion) return false;
    // Replay up to 3 plies of the PV (opponent capture, our recapture, ...).
    for (const u of afterPv.slice(0, 3)) {
      chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' });
    }
  } catch {
    return false;
  }
  const after = materialOf(chess, mover) - materialOf(chess, opp);
  return before - after >= 2;
}

export function classifyMove(input: ClassifyInput): ClassifyOutput {
  const mover = new Chess(input.fenBefore).turn();
  const pov = (cp: number) => (mover === 'w' ? cp : -cp);
  const winBefore = winPercent(pov(input.before.cp));
  const winAfter = winPercent(pov(input.after.cp));
  const loss = Math.max(0, winBefore - winAfter);
  const isBest = input.played === input.before.best;

  let cls: MoveClass;
  if (input.legalMoveCount === 1) cls = 'forced';
  else if (input.isBook && loss < 6) cls = 'book';
  else if ((isBest || loss < 2) && winAfter >= 45 && winBefore < 97 && isSacrifice(input.fenBefore, input.played, input.after.pv)) {
    cls = 'brilliant';
  } else if (
    isBest &&
    input.before.secondCp !== undefined &&
    winBefore - winPercent(pov(input.before.secondCp)) >= 18 &&
    winAfter >= 35 &&
    winBefore < 95
  ) {
    cls = 'great';
  } else if (isBest || loss < 0.6) cls = 'best';
  else if (loss < 2.5) cls = 'excellent';
  else if (loss < 5.5) cls = 'good';
  else if ((input.prevOpponentLoss ?? 0) >= 12 && winBefore >= 62 && loss >= 8 && winAfter < 62) cls = 'miss';
  else if (loss < 10) cls = 'inaccuracy';
  else if (loss < 20) cls = 'mistake';
  else cls = 'blunder';

  return { cls, winBefore, winAfter, loss };
}

/** SAN of a UCI move in `fen`, or the raw UCI if illegal. */
export function sanOf(fen: string, uci: string | null): string {
  if (!uci) return '';
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }).san;
  } catch {
    return uci;
  }
}

/** SAN sequence of a PV (first `n` moves). */
export function pvToSan(fen: string, pv: string[], n = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of pv.slice(0, n)) {
    try {
      out.push(chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' }).san);
    } catch {
      break;
    }
  }
  return out;
}

/** Template coach line explaining a classified move. */
export function coachLine(o: {
  cls: MoveClass;
  san: string;
  bestSan: string;
  replySan?: string;
  mateIn?: number;
  sacrifice?: boolean;
  materialSwing?: number;
}): string {
  switch (o.cls) {
    case 'brilliant':
      return `${o.san} is brilliant — a real sacrifice that the engine confirms holds up.`;
    case 'great':
      return `${o.san} is great: the only move that keeps your position together.`;
    case 'best':
      return `${o.san} is the best move.`;
    case 'excellent':
      return `${o.san} is excellent — almost as strong as ${o.bestSan}.`;
    case 'good':
      return `${o.san} is good. ${o.bestSan} was a little more precise.`;
    case 'book':
      return `${o.san} is a known opening move.`;
    case 'forced':
      return `${o.san} was the only legal move.`;
    case 'inaccuracy':
      return `${o.san} is an inaccuracy. ${o.bestSan} kept more of your advantage.`;
    case 'mistake':
      return o.replySan
        ? `${o.san} is a mistake — it allows ${o.replySan}. ${o.bestSan} was better.`
        : `${o.san} is a mistake. ${o.bestSan} was better.`;
    case 'miss':
      return o.mateIn
        ? `You missed a mate in ${o.mateIn} starting with ${o.bestSan}.`
        : `${o.san} misses the chance your opponent gave you: ${o.bestSan} wins material.`;
    case 'blunder':
      if (o.replySan && o.mateIn) return `${o.san} is a blunder — ${o.replySan} leads to mate.`;
      return o.replySan
        ? `${o.san} is a blunder — ${o.replySan} punishes it. ${o.bestSan} was the move.`
        : `${o.san} is a blunder. ${o.bestSan} was the move.`;
  }
}

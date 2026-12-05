import { Chess } from 'chess.js';
import { getAnalysisEngine, toWhiteCp } from '../engine/stockfish';
import { gameAccuracy, estimateRatingFromAccuracy, winPercent } from './accuracy';
import { classifyMove, coachLine, pvToSan, sanOf, type MoveClass, type PlyEval } from './classify';
import { isBookPosition, loadOpenings, openingForLine, type OpeningInfo } from './openings';

export interface ReviewMove {
  ply: number;
  san: string;
  uci: string;
  color: 'w' | 'b';
  cls: MoveClass;
  loss: number;
  winBefore: number;
  winAfter: number;
  bestUci: string | null;
  bestSan: string;
  bestLineSan: string[];
  coach: string;
  fenBefore: string;
  fenAfter: string;
}

export interface GameReview {
  version: 1;
  depth: number;
  startFen: string;
  moves: ReviewMove[];
  /** White-POV centipawns per position (index 0 = start). */
  evals: number[];
  /** White win% per position. */
  winsWhite: number[];
  accuracy: { w: number; b: number };
  estRating: { w: number; b: number };
  counts: { w: Partial<Record<MoveClass, number>>; b: Partial<Record<MoveClass, number>> };
  opening: OpeningInfo | null;
  /** Plies with the largest swings, most dramatic first. */
  keyMoments: number[];
}

export interface AnalyzeOptions {
  depth?: number;
  /** Per-position node budget: quiet positions stop at `depth`, sharp ones at this cap. */
  nodes?: number;
  onProgress?: (done: number, total: number, partial?: PlyEval) => void;
  signal?: { cancelled: boolean };
}

function terminalEval(chess: Chess): PlyEval | null {
  if (chess.isCheckmate()) {
    // Side to move is mated.
    return { cp: chess.turn() === 'w' ? -100000 : 100000, best: null, pv: [], mate: 0 };
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial() || chess.isThreefoldRepetition()) {
    return { cp: 0, best: null, pv: [] };
  }
  return null;
}

export async function evaluatePosition(fen: string, depth: number, nodes?: number): Promise<PlyEval> {
  const chess = new Chess(fen);
  const term = terminalEval(chess);
  if (term) return term;
  const engine = getAnalysisEngine();
  const res = await engine.search(fen, { depth, nodes, multipv: 2 });
  const stm = chess.turn();
  const l0 = res.lines[0];
  const l1 = res.lines[1];
  return {
    cp: l0 ? toWhiteCp(l0, stm) : 0,
    best: res.bestmove,
    secondCp: l1 ? toWhiteCp(l1, stm) : undefined,
    pv: l0?.pv ?? [],
    mate: l0?.mate,
  };
}

export async function analyzeGame(startFen: string, uciMoves: string[], opts: AnalyzeOptions = {}): Promise<GameReview> {
  const depth = opts.depth ?? 14;
  await loadOpenings();
  const engine = getAnalysisEngine();
  await engine.newGame();

  const fens: string[] = [startFen];
  const chess = new Chess(startFen);
  const legalCounts: number[] = [];
  const sans: string[] = [];
  for (const u of uciMoves) {
    legalCounts.push(chess.moves().length);
    const m = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' });
    sans.push(m.san);
    fens.push(chess.fen());
  }

  const evals: PlyEval[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (opts.signal?.cancelled) throw new Error('cancelled');
    const ev = await evaluatePosition(fens[i], depth, opts.nodes);
    evals.push(ev);
    opts.onProgress?.(i + 1, fens.length, ev);
  }

  const moves: ReviewMove[] = [];
  let leftBook = false;
  let prevLoss = 0;
  for (let i = 0; i < uciMoves.length; i++) {
    const fenBefore = fens[i];
    const fenAfter = fens[i + 1];
    const book = !leftBook && i < 30 && isBookPosition(fenAfter);
    if (!book) leftBook = true;
    const out = classifyMove({
      fenBefore,
      played: uciMoves[i],
      before: evals[i],
      after: evals[i + 1],
      isBook: book,
      legalMoveCount: legalCounts[i],
      prevOpponentLoss: prevLoss,
    });
    prevLoss = out.loss;
    const bestSan = sanOf(fenBefore, evals[i].best);
    const replySan = evals[i + 1].pv[0] ? sanOf(fenAfter, evals[i + 1].pv[0]) : undefined;
    const mateAfter = evals[i + 1].mate;
    const color = new Chess(fenBefore).turn();
    moves.push({
      ply: i + 1,
      san: sans[i],
      uci: uciMoves[i],
      color,
      cls: out.cls,
      loss: out.loss,
      winBefore: out.winBefore,
      winAfter: out.winAfter,
      bestUci: evals[i].best,
      bestSan,
      bestLineSan: pvToSan(fenBefore, evals[i].pv, 8),
      coach: coachLine({
        cls: out.cls,
        san: sans[i],
        bestSan,
        replySan,
        mateIn: out.cls === 'miss' ? evals[i].mate : mateAfter !== undefined && mateAfter > 0 ? mateAfter : undefined,
      }),
      fenBefore,
      fenAfter,
    });
  }

  const evalsWhite = evals.map((e) => e.cp);
  const winsWhite = evalsWhite.map((cp) => winPercent(cp));
  const startTurn = new Chess(startFen).turn();
  const accW = gameAccuracy(winsWhite, 'w', startTurn);
  const accB = gameAccuracy(winsWhite, 'b', startTurn);
  const counts: GameReview['counts'] = { w: {}, b: {} };
  for (const m of moves) counts[m.color][m.cls] = (counts[m.color][m.cls] ?? 0) + 1;

  const swings = moves
    .map((m) => ({ ply: m.ply, swing: Math.abs(winsWhite[m.ply] - winsWhite[m.ply - 1]), cls: m.cls }))
    .filter((s) => s.swing >= 10 || s.cls === 'brilliant' || s.cls === 'great')
    .sort((a, b) => b.swing - a.swing)
    .slice(0, 6)
    .map((s) => s.ply)
    .sort((a, b) => a - b);

  return {
    version: 1,
    depth,
    startFen,
    moves,
    evals: evalsWhite,
    winsWhite,
    accuracy: { w: accW, b: accB },
    estRating: { w: estimateRatingFromAccuracy(accW), b: estimateRatingFromAccuracy(accB) },
    counts,
    opening: openingForLine(fens.slice(1)),
    keyMoments: swings,
  };
}

import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';

export type GameMode = 'ai' | 'local';
export type AiDifficulty = 1 | 2 | 3;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type EndReason =
  | 'checkmate'
  | 'stalemate'
  | 'threefold'
  | 'fifty-move'
  | 'insufficient'
  | 'resign'
  | 'timeout'
  | 'timeout-insufficient'
  | 'agreement'
  | 'abandon'
  | 'abort'
  | 'forfeit'
  | 'illegal';

export interface GameResult {
  /** null = draw (or aborted). */
  winner: Color | null;
  reason: EndReason;
}

export const END_REASON_LABEL: Record<EndReason, string> = {
  checkmate: 'by checkmate',
  stalemate: 'by stalemate',
  threefold: 'by repetition',
  'fifty-move': 'by the 50-move rule',
  insufficient: 'by insufficient material',
  resign: 'by resignation',
  timeout: 'on time',
  'timeout-insufficient': 'timeout vs insufficient material',
  agreement: 'by agreement',
  abandon: 'by abandonment',
  abort: 'game aborted',
  forfeit: 'by forfeit',
  illegal: 'by illegal move',
};

export interface BoardPiece {
  square: Square;
  type: PieceSymbol;
  color: Color;
}

export interface MoveRecord {
  ply: number;
  san: string;
  uci: string;
  from: Square;
  to: Square;
  color: Color;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  promotion?: PieceSymbol;
  isCheck: boolean;
  isCheckmate: boolean;
  isCastle: boolean;
  fenAfter: string;
}

export interface ChessSnapshot {
  fen: string;
  turn: Color;
  inCheck: boolean;
  isCheckmate: boolean;
  isStalemate: boolean;
  isDraw: boolean;
  isGameOver: boolean;
  checkedKingSquare: Square | null;
  pieces: BoardPiece[];
  history: MoveRecord[];
  capturedByWhite: PieceSymbol[];
  capturedByBlack: PieceSymbol[];
  lastMove: { from: Square; to: Square } | null;
  ply: number;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

export function squareToCoords(square: Square): { file: number; rank: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return { file, rank };
}

export function coordsToSquare(file: number, rank: number): Square {
  return `${FILES[file]}${rank + 1}` as Square;
}

export function uciOf(m: { from: string; to: string; promotion?: string }): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

export function parseUci(uci: string): { from: Square; to: Square; promotion?: PieceSymbol } {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: (uci[4] as PieceSymbol | undefined) || undefined,
  };
}

/** Position identity used for repetition / opening lookup: placement, side, castling, en-passant. */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

const STANDARD_ARMY: Array<[Exclude<PieceSymbol, 'k'>, number]> = [
  ['q', 1],
  ['r', 2],
  ['b', 2],
  ['n', 2],
  ['p', 8],
];

function computeInitialCaptured(fen: string): { byWhite: PieceSymbol[]; byBlack: PieceSymbol[] } {
  const probe = new Chess(fen);
  const counts: Record<Color, Record<PieceSymbol, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  };
  for (const row of probe.board()) {
    for (const cell of row) {
      if (cell) counts[cell.color][cell.type] += 1;
    }
  }
  const byWhite: PieceSymbol[] = [];
  const byBlack: PieceSymbol[] = [];
  for (const [type, expected] of STANDARD_ARMY) {
    // Promotions can push counts above the standard army; never go negative.
    const missingBlack = Math.max(0, expected - counts.b[type]);
    for (let i = 0; i < missingBlack; i++) byWhite.push(type);
    const missingWhite = Math.max(0, expected - counts.w[type]);
    for (let i = 0; i < missingWhite; i++) byBlack.push(type);
  }
  return { byWhite, byBlack };
}

function piecesFromChess(chess: Chess, turn: Color, inCheck: boolean): { pieces: BoardPiece[]; king: Square | null } {
  const pieces: BoardPiece[] = [];
  let king: Square | null = null;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell) continue;
      const square = `${FILES[f]}${RANKS[r]}` as Square;
      pieces.push({ square, type: cell.type, color: cell.color });
      if (inCheck && cell.type === 'k' && cell.color === turn) king = square;
    }
  }
  return { pieces, king };
}

/** Whether `color` still has mating material (used for timeout-vs-insufficient-material draws). */
export function hasMatingMaterial(fen: string, color: Color): boolean {
  const chess = new Chess(fen);
  let minors = 0;
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.color !== color) continue;
      if (cell.type === 'p' || cell.type === 'r' || cell.type === 'q') return true;
      if (cell.type === 'n' || cell.type === 'b') minors++;
    }
  }
  return minors >= 2;
}

/**
 * Game state wrapper around chess.js: move records with UCI + FEN after each ply,
 * navigable past positions, draw/end reasons and PGN I/O.
 */
export class ChessMatchEngine {
  private chess: Chess;
  private records: MoveRecord[] = [];
  private initialFen: string;
  private initialCaptured: { byWhite: PieceSymbol[]; byBlack: PieceSymbol[] };
  private snapCache: ChessSnapshot | null = null;
  private pastCache = new Map<number, ChessSnapshot>();

  constructor(fen?: string) {
    this.chess = new Chess(fen);
    this.initialFen = this.chess.fen();
    this.initialCaptured = computeInitialCaptured(this.initialFen);
  }

  private invalidate(): void {
    this.snapCache = null;
    this.pastCache.clear();
  }

  get startFen(): string {
    return this.initialFen;
  }

  loadFen(fen: string): ChessSnapshot {
    this.chess = new Chess(fen);
    this.initialFen = this.chess.fen();
    this.initialCaptured = computeInitialCaptured(this.initialFen);
    this.records = [];
    this.invalidate();
    return this.getSnapshot();
  }

  /** Loads a PGN (or a list of UCI/SAN moves from a start FEN). Throws on invalid input. */
  loadPgn(pgn: string): ChessSnapshot {
    const probe = new Chess();
    probe.loadPgn(pgn);
    const header = probe.getHeaders();
    const start = header.FEN || START_FEN;
    const moves = probe.history();
    this.loadFen(start);
    for (const san of moves) {
      if (!this.makeMoveSan(san)) throw new Error(`Illegal move in PGN: ${san}`);
    }
    return this.getSnapshot();
  }

  loadMoves(startFen: string, uciMoves: string[]): ChessSnapshot {
    this.loadFen(startFen);
    for (const uci of uciMoves) {
      const m = parseUci(uci);
      if (!this.makeMove(m.from, m.to, m.promotion)) throw new Error(`Illegal move: ${uci}`);
    }
    return this.getSnapshot();
  }

  reset(): ChessSnapshot {
    this.chess = new Chess(this.initialFen);
    this.records = [];
    this.invalidate();
    return this.getSnapshot();
  }

  getFen(): string {
    return this.chess.fen();
  }

  get ply(): number {
    return this.records.length;
  }

  get turn(): Color {
    return this.chess.turn();
  }

  getHistory(): readonly MoveRecord[] {
    return this.records;
  }

  getUciMoves(): string[] {
    return this.records.map((r) => r.uci);
  }

  fenAt(ply: number): string {
    if (ply <= 0) return this.initialFen;
    return this.records[Math.min(ply, this.records.length) - 1].fenAfter;
  }

  getLegalMovesFrom(square: Square): Move[] {
    return this.chess.moves({ square, verbose: true });
  }

  allLegalMoves(): Move[] {
    return this.chess.moves({ verbose: true });
  }

  /**
   * Squares a piece of `color` could reach if it were that side's turn — used for premove targets.
   * Falls back to every square when flipping the side to move yields an invalid position.
   */
  premoveTargets(square: Square): Square[] {
    const piece = this.chess.get(square);
    if (!piece) return [];
    const parts = this.chess.fen().split(' ');
    parts[1] = piece.color;
    parts[3] = '-';
    try {
      const probe = new Chess(parts.join(' '), { skipValidation: true } as never);
      const targets = probe.moves({ square, verbose: true }).map((m) => m.to);
      // Pawns may premove-capture diagonally onto pieces that will be there later.
      if (piece.type === 'p') {
        const { file, rank } = squareToCoords(square);
        const dir = piece.color === 'w' ? 1 : -1;
        for (const df of [-1, 1]) {
          const f = file + df;
          const r = rank + dir;
          if (f >= 0 && f < 8 && r >= 0 && r < 8) targets.push(coordsToSquare(f, r));
        }
      }
      return Array.from(new Set(targets));
    } catch {
      const all: Square[] = [];
      for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) all.push(coordsToSquare(f, r));
      return all.filter((s) => s !== square);
    }
  }

  needsPromotion(from: Square, to: Square): boolean {
    const moves = this.chess.moves({ square: from, verbose: true });
    return moves.some((m) => m.to === to && Boolean(m.promotion));
  }

  isLegal(from: Square, to: Square, promotion?: PieceSymbol): boolean {
    return this.chess
      .moves({ square: from, verbose: true })
      .some((m) => m.to === to && (!m.promotion || !promotion || m.promotion === promotion));
  }

  private record(move: Move): MoveRecord {
    const record: MoveRecord = {
      ply: this.records.length + 1,
      san: move.san,
      uci: uciOf(move),
      from: move.from,
      to: move.to,
      color: move.color,
      piece: move.piece,
      captured: move.captured,
      promotion: move.promotion,
      isCheck: this.chess.inCheck(),
      isCheckmate: this.chess.isCheckmate(),
      isCastle: move.isKingsideCastle() || move.isQueensideCastle(),
      fenAfter: this.chess.fen(),
    };
    this.records.push(record);
    this.invalidate();
    return record;
  }

  makeMove(from: Square, to: Square, promotion: PieceSymbol = 'q'): MoveRecord | null {
    try {
      const needs = this.needsPromotion(from, to);
      const move = this.chess.move(needs ? { from, to, promotion } : { from, to });
      if (!move) return null;
      return this.record(move);
    } catch {
      return null;
    }
  }

  makeMoveSan(san: string): MoveRecord | null {
    try {
      const move = this.chess.move(san);
      if (!move) return null;
      return this.record(move);
    } catch {
      return null;
    }
  }

  makeMoveUci(uci: string): MoveRecord | null {
    const m = parseUci(uci);
    return this.makeMove(m.from, m.to, m.promotion ?? 'q');
  }

  undoLastMove(): MoveRecord | null {
    const undone = this.chess.undo();
    if (!undone) return null;
    this.invalidate();
    return this.records.pop() ?? null;
  }

  /** Truncate the game to `ply` half-moves (used by analysis variations and takebacks). */
  truncate(ply: number): void {
    while (this.records.length > ply) this.undoLastMove();
  }

  /** Rule-based end of game, or null while play continues. Does not include clock/resign results. */
  ruleResult(): GameResult | null {
    const c = this.chess;
    if (c.isCheckmate()) return { winner: c.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
    if (c.isStalemate()) return { winner: null, reason: 'stalemate' };
    if (c.isInsufficientMaterial()) return { winner: null, reason: 'insufficient' };
    if (c.isThreefoldRepetition()) return { winner: null, reason: 'threefold' };
    if (c.isDrawByFiftyMoves()) return { winner: null, reason: 'fifty-move' };
    return null;
  }

  pgn(headers: Record<string, string> = {}): string {
    const out = new Chess(this.initialFen);
    for (const r of this.records) out.move(r.promotion ? { from: r.from, to: r.to, promotion: r.promotion } : { from: r.from, to: r.to });
    if (this.initialFen !== START_FEN) {
      out.setHeader('SetUp', '1');
      out.setHeader('FEN', this.initialFen);
    }
    for (const [k, v] of Object.entries(headers)) out.setHeader(k, v);
    return out.pgn();
  }

  getSnapshot(): ChessSnapshot {
    if (this.snapCache) return this.snapCache;
    const inCheck = this.chess.inCheck();
    const turn = this.chess.turn();
    const { pieces, king } = piecesFromChess(this.chess, turn, inCheck);

    const capturedByWhite: PieceSymbol[] = [...this.initialCaptured.byWhite];
    const capturedByBlack: PieceSymbol[] = [...this.initialCaptured.byBlack];
    for (const rec of this.records) {
      if (!rec.captured) continue;
      if (rec.color === 'w') capturedByWhite.push(rec.captured);
      else capturedByBlack.push(rec.captured);
    }

    const last = this.records[this.records.length - 1];
    this.snapCache = {
      fen: this.chess.fen(),
      turn,
      inCheck,
      isCheckmate: this.chess.isCheckmate(),
      isStalemate: this.chess.isStalemate(),
      isDraw: this.chess.isDraw(),
      isGameOver: this.chess.isGameOver(),
      checkedKingSquare: king,
      pieces,
      history: this.records.slice(),
      capturedByWhite,
      capturedByBlack,
      lastMove: last ? { from: last.from, to: last.to } : null,
      ply: this.records.length,
    };
    return this.snapCache;
  }

  /** Snapshot of the position after `ply` half-moves (0 = start), for move-list navigation. */
  snapshotAt(ply: number): ChessSnapshot {
    if (ply >= this.records.length) return this.getSnapshot();
    const cached = this.pastCache.get(ply);
    if (cached) return cached;
    const fen = this.fenAt(ply);
    const probe = new Chess(fen);
    const inCheck = probe.inCheck();
    const turn = probe.turn();
    const { pieces, king } = piecesFromChess(probe, turn, inCheck);
    const history = this.records.slice(0, ply);
    const capturedByWhite: PieceSymbol[] = [...this.initialCaptured.byWhite];
    const capturedByBlack: PieceSymbol[] = [...this.initialCaptured.byBlack];
    for (const rec of history) {
      if (!rec.captured) continue;
      if (rec.color === 'w') capturedByWhite.push(rec.captured);
      else capturedByBlack.push(rec.captured);
    }
    const last = history[history.length - 1];
    const snap: ChessSnapshot = {
      fen,
      turn,
      inCheck,
      isCheckmate: probe.isCheckmate(),
      isStalemate: probe.isStalemate(),
      isDraw: probe.isDraw(),
      isGameOver: probe.isGameOver(),
      checkedKingSquare: king,
      pieces,
      history,
      capturedByWhite,
      capturedByBlack,
      lastMove: last ? { from: last.from, to: last.to } : null,
      ply,
    };
    this.pastCache.set(ply, snap);
    return snap;
  }
}

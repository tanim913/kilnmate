import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';

export type GameMode = 'ai' | 'local';
export type AiDifficulty = 1 | 2 | 3;

export interface BoardPiece {
  square: Square;
  type: PieceSymbol;
  color: Color;
}

export interface MoveRecord {
  ply: number;
  san: string;
  from: Square;
  to: Square;
  color: Color;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  promotion?: PieceSymbol;
  isCheck: boolean;
  isCheckmate: boolean;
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
    const missingBlack = Math.max(0, expected - counts.b[type]);
    for (let i = 0; i < missingBlack; i++) byWhite.push(type);
    const missingWhite = Math.max(0, expected - counts.w[type]);
    for (let i = 0; i < missingWhite; i++) byBlack.push(type);
  }
  return { byWhite, byBlack };
}

export class ChessMatchEngine {
  private chess: Chess;
  private records: MoveRecord[] = [];
  private initialFen: string;
  private initialCaptured: { byWhite: PieceSymbol[]; byBlack: PieceSymbol[] };

  constructor(fen?: string) {
    this.chess = new Chess(fen);
    this.initialFen = this.chess.fen();
    this.initialCaptured = computeInitialCaptured(this.initialFen);
  }

  loadFen(fen: string): ChessSnapshot {
    this.chess = new Chess(fen);
    this.initialFen = this.chess.fen();
    this.initialCaptured = computeInitialCaptured(this.initialFen);
    this.records = [];
    return this.getSnapshot();
  }

  reset(): ChessSnapshot {
    this.chess = new Chess(this.initialFen);
    this.records = [];
    return this.getSnapshot();
  }

  getFen(): string {
    return this.chess.fen();
  }

  getLegalMovesFrom(square: Square): Move[] {
    return this.chess.moves({ square, verbose: true });
  }

  needsPromotion(from: Square, to: Square): boolean {
    const moves = this.chess.moves({ square: from, verbose: true });
    return moves.some((m) => m.to === to && Boolean(m.promotion));
  }

  makeMove(from: Square, to: Square, promotion: PieceSymbol = 'q'): MoveRecord | null {
    try {
      const move = this.chess.move({ from, to, promotion });
      if (!move) return null;
      const record: MoveRecord = {
        ply: this.records.length + 1,
        san: move.san,
        from: move.from,
        to: move.to,
        color: move.color,
        piece: move.piece,
        captured: move.captured,
        promotion: move.promotion,
        isCheck: this.chess.inCheck(),
        isCheckmate: this.chess.isCheckmate(),
      };
      this.records.push(record);
      return record;
    } catch {
      return null;
    }
  }

  undoLastMove(): MoveRecord | null {
    const undone = this.chess.undo();
    if (!undone) return null;
    return this.records.pop() ?? null;
  }

  getSnapshot(): ChessSnapshot {
    const pieces: BoardPiece[] = [];
    const board = this.chess.board();
    let checkedKingSquare: Square | null = null;
    const inCheck = this.chess.inCheck();
    const turn = this.chess.turn();

    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = board[r][f];
        if (!cell) continue;
        const square = `${FILES[f]}${RANKS[r]}` as Square;
        pieces.push({
          square,
          type: cell.type,
          color: cell.color,
        });
        if (inCheck && cell.type === 'k' && cell.color === turn) {
          checkedKingSquare = square;
        }
      }
    }

    const capturedByWhite: PieceSymbol[] = [...this.initialCaptured.byWhite];
    const capturedByBlack: PieceSymbol[] = [...this.initialCaptured.byBlack];
    for (const rec of this.records) {
      if (!rec.captured) continue;
      if (rec.color === 'w') capturedByWhite.push(rec.captured);
      else capturedByBlack.push(rec.captured);
    }

    const last = this.records[this.records.length - 1];

    return {
      fen: this.chess.fen(),
      turn,
      inCheck,
      isCheckmate: this.chess.isCheckmate(),
      isStalemate: this.chess.isStalemate(),
      isDraw: this.chess.isDraw(),
      isGameOver: this.chess.isGameOver(),
      checkedKingSquare,
      pieces,
      history: [...this.records],
      capturedByWhite,
      capturedByBlack,
      lastMove: last ? { from: last.from, to: last.to } : null,
      ply: this.records.length,
    };
  }
}

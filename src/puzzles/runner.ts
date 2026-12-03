import type { Color } from 'chess.js';
import { game, type GameDriver } from '../game/GameController';
import { parseUci, type MoveRecord } from '../chess/engine';
import { playSound } from '../audio/sound';

export interface PuzzleLine {
  fen: string;
  /** moves[0] is the opponent's set-up move when `setupMove` is true. */
  moves: string[];
  setupMove: boolean;
}

export interface RunnerCallbacks {
  onSolved(clean: boolean): void;
  onMistake(rec: MoveRecord): void;
  onProgress?(index: number): void;
}

/**
 * Drives a puzzle or lesson line on the shared board: plays the set-up move, checks the user's
 * moves (a different move that mates also counts), auto-plays replies.
 */
export function runPuzzle(line: PuzzleLine, cb: RunnerCallbacks, opts: { title?: string; replyDelay?: number } = {}): { hint(): void; showSolution(): Promise<void>; userColor: Color } {
  let idx = line.setupMove ? 1 : 0;
  let failed = false;
  let busy = line.setupMove;
  const startTurn: Color = line.fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const userColor: Color = line.setupMove ? (startTurn === 'w' ? 'b' : 'w') : startTurn;
  const delay = opts.replyDelay ?? 420;

  const driver: GameDriver = {
    kind: 'puzzle',
    canMove: (c) => c === userColor && !busy && idx < line.moves.length,
    onUserMove: (rec) => {
      const expected = line.moves[idx];
      const exact = rec.uci === expected;
      const mates = game.engine.ruleResult()?.reason === 'checkmate';
      if (exact || mates) {
        idx++;
        game.arrows.value = [];
        if (idx >= line.moves.length || mates) {
          playSound('correct');
          cb.onSolved(!failed);
          return;
        }
        cb.onProgress?.(idx);
        busy = true;
        window.setTimeout(() => {
          if (game.driver !== driver) return;
          game.applyUci(line.moves[idx]);
          idx++;
          busy = false;
          if (idx >= line.moves.length) {
            playSound('correct');
            cb.onSolved(!failed);
          }
        }, delay);
        return;
      }
      failed = true;
      playSound('wrong');
      cb.onMistake(rec);
      busy = true;
      window.setTimeout(() => {
        if (game.driver !== driver) return;
        game.undo(1);
        busy = false;
      }, 650);
    },
  };

  game.start({ driver, fen: line.fen, title: opts.title ?? 'Puzzle', userColor, orientation: userColor, players: { w: { name: 'White' }, b: { name: 'Black' } } });
  if (line.setupMove) {
    window.setTimeout(() => {
      if (game.driver !== driver) return;
      game.applyUci(line.moves[0]);
      busy = false;
    }, 650);
  }

  return {
    userColor,
    hint: () => {
      const m = line.moves[idx];
      if (!m || busy) return;
      failed = true;
      const { from } = parseUci(m);
      game.marks.value = [from];
    },
    showSolution: async () => {
      failed = true;
      busy = true;
      while (idx < line.moves.length && game.driver === driver) {
        game.applyUci(line.moves[idx]);
        idx++;
        await new Promise((r) => setTimeout(r, 700));
      }
    },
  };
}

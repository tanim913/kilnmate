import { describe, expect, it } from 'vitest';
import { gameAccuracy, moveAccuracy, winPercent } from '../src/review/accuracy';
import { classifyMove, isSacrifice, sanOf } from '../src/review/classify';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('accuracy', () => {
  it('win percent is 50 at 0 and symmetric', () => {
    expect(winPercent(0)).toBeCloseTo(50);
    expect(winPercent(300) + winPercent(-300)).toBeCloseTo(100);
  });
  it('move accuracy is ~100 for no loss and falls with loss', () => {
    expect(moveAccuracy(60, 60)).toBe(100);
    expect(moveAccuracy(60, 30)).toBeLessThan(40);
  });
  it('perfect game is 100%', () => {
    expect(gameAccuracy([50, 50, 50, 50, 50], 'w')).toBeCloseTo(100, 0);
  });
});

describe('classify', () => {
  it('labels the engine best move as best', () => {
    const out = classifyMove({
      fenBefore: START,
      played: 'e2e4',
      before: { cp: 30, best: 'e2e4', pv: ['e2e4'] },
      after: { cp: 30, best: 'e7e5', pv: ['e7e5'] },
      isBook: false,
      legalMoveCount: 20,
    });
    expect(out.cls).toBe('best');
  });
  it('labels a huge drop as blunder', () => {
    const out = classifyMove({
      fenBefore: START,
      played: 'f2f3',
      before: { cp: 30, best: 'e2e4', pv: [] },
      after: { cp: -900, best: 'e7e5', pv: [] },
      isBook: false,
      legalMoveCount: 20,
    });
    expect(out.cls).toBe('blunder');
  });
  it('detects a queen sacrifice', () => {
    // White queen to h7 can be taken by the rook; mover loses 9 for nothing material-wise.
    const fen = '6rk/6pp/8/8/8/8/5PPP/3Q2K1 w - - 0 1';
    expect(isSacrifice(fen, 'd1d8', ['g8d8'])).toBe(true);
    expect(sanOf(fen, 'd1d8')).toBe('Qd8');
  });
});

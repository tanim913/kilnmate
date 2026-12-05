import { describe, expect, it } from 'vitest';
import { ChessMatchEngine } from '../src/chess/engine';
import { applyPremoves, premoveCastling, premoveTargets } from '../src/chess/premove';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('premove queue', () => {
  it('plays queued premoves onto the board in order', () => {
    const pieces = new ChessMatchEngine(START).getSnapshot().pieces;
    const board = applyPremoves(pieces, [
      { from: 'e2', to: 'e4' },
      { from: 'g1', to: 'f3' },
      { from: 'f1', to: 'c4' },
    ]);
    const at = (s: string) => board.find((p) => p.square === s);
    expect(at('e4')?.type).toBe('p');
    expect(at('f3')?.type).toBe('n');
    expect(at('c4')?.type).toBe('b');
    expect(at('e2') ?? at('g1') ?? at('f1')).toBeUndefined();
    expect(board).toHaveLength(32);
  });

  it('lets a later premove start from where an earlier one landed', () => {
    const pieces = new ChessMatchEngine(START).getSnapshot().pieces;
    const after = applyPremoves(pieces, [{ from: 'g1', to: 'f3' }]);
    expect(premoveTargets(after, 'f3')).toEqual(expect.arrayContaining(['e5', 'g5', 'h4', 'd4']));
    // The bishop's path opens once e2 is premoved away.
    expect(premoveTargets(pieces, 'f1')).toEqual([]);
    const opened = applyPremoves(pieces, [{ from: 'e2', to: 'e4' }]);
    expect(premoveTargets(opened, 'f1')).toEqual(expect.arrayContaining(['e2', 'd3', 'c4', 'b5', 'a6']));
  });

  it('runs lines through enemy pieces but never onto the player\'s own', () => {
    const pieces = new ChessMatchEngine('4k3/8/8/3p4/8/8/8/R3K3 w Q - 0 1').getSnapshot().pieces;
    const rook = premoveTargets(pieces, 'a1');
    expect(rook).toContain('a8');
    expect(rook).toContain('d1');
    expect(rook).not.toContain('e1');
    // Pawns may queue a capture on either diagonal.
    const pawn = new ChessMatchEngine('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1').getSnapshot().pieces;
    expect(premoveTargets(pawn, 'e2').sort()).toEqual(['d3', 'e3', 'e4', 'f3']);
  });

  it('castles in the queue and loses the right once the king or rook moved', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const pieces = new ChessMatchEngine(fen).getSnapshot().pieces;
    expect(premoveTargets(pieces, 'e1', premoveCastling('KQkq', pieces, []))).toEqual(expect.arrayContaining(['g1', 'c1']));
    const castled = applyPremoves(pieces, [{ from: 'e1', to: 'g1' }]);
    expect(castled.find((p) => p.square === 'f1')?.type).toBe('r');
    expect(castled.find((p) => p.square === 'h1')).toBeUndefined();
    const rookMoved = [{ from: 'h1' as const, to: 'h2' as const }];
    const board = applyPremoves(pieces, rookMoved);
    expect(premoveCastling('KQkq', board, rookMoved)).toBe('Qkq');
  });

  it('promotes a premoved pawn to the chosen piece, a queen by default', () => {
    const pieces = new ChessMatchEngine('4k3/P7/8/8/8/8/8/4K3 w - - 0 1').getSnapshot().pieces;
    expect(applyPremoves(pieces, [{ from: 'a7', to: 'a8' }]).find((p) => p.square === 'a8')?.type).toBe('q');
    expect(applyPremoves(pieces, [{ from: 'a7', to: 'a8', promotion: 'n' }]).find((p) => p.square === 'a8')?.type).toBe('n');
  });
});

describe('premove queue in a game', () => {
  async function setup() {
    // GameController only needs timers and listeners from window outside a browser.
    (globalThis as { window?: unknown }).window ??= {
      addEventListener() {},
      removeEventListener() {},
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };
    const { GameController } = await import('../src/game/GameController');
    const game = new GameController();
    const sent: string[] = [];
    game.start({
      driver: {
        kind: 'bot',
        canMove: (c) => c === 'w',
        canPremove: (c) => c === 'w',
        onUserMove: (rec) => void sent.push(rec.uci),
      },
      userColor: 'w',
    });
    const flush = () => new Promise((r) => setTimeout(r, 0));
    return { game, sent, flush };
  }

  it('plays one queued premove after each opponent move', async () => {
    const { game, sent, flush } = await setup();
    expect(game.tryUserMove('e2', 'e4')).toBe(true);
    // Black to move: queue three moves in a row, each from the premove board.
    expect(game.tryUserMove('g1', 'f3')).toBe(true);
    expect(game.tryUserMove('f1', 'c4')).toBe(true);
    expect(game.tryUserMove('e1', 'g1')).toBe(true);
    expect(game.premoves.value).toHaveLength(3);
    game.applyUci('e7e5');
    await flush();
    game.applyUci('b8c6');
    await flush();
    game.applyUci('g8f6');
    await flush();
    expect(sent).toEqual(['e2e4', 'g1f3', 'f1c4', 'e1g1']);
    expect(game.premoves.value).toHaveLength(0);
    game.stop();
  });

  it('cancels the whole queue when the next premove is illegal', async () => {
    const { game, sent, flush } = await setup();
    game.tryUserMove('e2', 'e4');
    game.tryUserMove('d1', 'h5'); // e2 is free on the premove board, so the queen can go
    game.tryUserMove('h5', 'f7');
    expect(game.premoves.value).toHaveLength(2);
    game.applyUci('g7g6'); // guards h5, but the premove is legal, so it plays
    await flush();
    expect(sent).toEqual(['e2e4', 'd1h5']);
    game.applyUci('g6h5'); // takes the queen: the next premove's piece is gone
    await flush();
    expect(sent).toEqual(['e2e4', 'd1h5']);
    expect(game.premoves.value).toHaveLength(0);
    game.stop();
  });

  it('right click (cancelPremoves) clears the queue', async () => {
    const { game } = await setup();
    game.tryUserMove('e2', 'e4');
    game.tryUserMove('d2', 'd4');
    game.tryUserMove('g1', 'f3');
    game.cancelPremoves();
    expect(game.premoves.value).toEqual([]);
    game.stop();
  });
});

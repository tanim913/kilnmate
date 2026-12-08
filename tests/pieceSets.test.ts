import { describe, expect, it } from 'vitest';
import themes from '../cms-data/themes.json';
import { MIN_PIECE_CONTRAST, PIECE_SETS, contrast, luminance, pieceColors, separate } from '../src/app/pieceSets';
import { PIECE_STYLES, createPieceGeometries } from '../src/webgl/pieceGeometry';

describe('piece glaze sets', () => {
  it('keeps every glaze clear of the squares it stands on, on every board', () => {
    for (const t of themes) {
      for (const set of [null, ...PIECE_SETS]) {
        const c = pieceColors(set, t);
        const label = `${set?.id ?? 'atmosphere'} on ${t.id}`;
        expect(contrast(c.white, t.lightSquare), label).toBeGreaterThanOrEqual(MIN_PIECE_CONTRAST - 0.01);
        // White and black glazes always read as two sides.
        expect(contrast(c.white, c.black), label).toBeGreaterThan(2.5);
      }
    }
  });

  it('leaves a pair alone when it already separates', () => {
    const t = themes.find((x) => x.id === 'blue-hour-caustics')!;
    expect(pieceColors(null, t)).toEqual({ white: t.whitePiece, black: t.blackPiece });
    const porcelain = PIECE_SETS.find((p) => p.id === 'porcelain')!;
    expect(pieceColors(porcelain, t)).toEqual({ white: porcelain.white, black: porcelain.black });
  });

  it('lifts or deepens a glaze but keeps its hue family', () => {
    const lifted = separate('#cdbf9f', '#b9b09d', true);
    expect(luminance(lifted)).toBeGreaterThan(luminance('#cdbf9f'));
    expect(contrast(lifted, '#b9b09d')).toBeGreaterThanOrEqual(MIN_PIECE_CONTRAST);
    const deepened = separate('#cf9f5c', '#b9b09d', false);
    expect(luminance(deepened)).toBeLessThan(luminance('#cf9f5c'));
    // Still warmer than it is blue.
    const [r, , b] = [1, 3, 5].map((i) => parseInt(deepened.slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(b);
  });

  it('keeps the Clean board light squares off paper white', () => {
    const clean = themes.find((x) => x.id === 'clean-studio')!;
    expect(luminance(clean.lightSquare)).toBeLessThan(0.55);
    expect(contrast(clean.lightSquare, clean.darkSquare)).toBeGreaterThan(3);
  });
});

describe('piece sculpts', () => {
  it('builds every piece in every style, with the usual height order', () => {
    for (const style of PIECE_STYLES) {
      const g = createPieceGeometries(16, style);
      const h = (k: keyof typeof g) => {
        g[k].computeBoundingBox();
        return g[k].boundingBox!.max.y;
      };
      for (const k of ['p', 'n', 'b', 'r', 'q', 'k'] as const) {
        expect(g[k].attributes.position.count, `${style} ${k}`).toBeGreaterThan(0);
        expect(Number.isFinite(h(k)), `${style} ${k}`).toBe(true);
      }
      // King tallest, queen next, pawn shortest: the silhouettes keep their ranking.
      expect(h('k'), style).toBeGreaterThan(h('q'));
      expect(h('q'), style).toBeGreaterThan(h('b'));
      expect(h('p'), style).toBeLessThan(Math.min(h('r'), h('n'), h('b')));
    }
  });
});

describe('bishop mitre cut', () => {
  it('carves a dark slit into one side of every bishop, and nowhere on the pawn', () => {
    for (const style of PIECE_STYLES) {
      const g = createPieceGeometries(32, style);
      const darkest = (k: 'b' | 'p') => {
        const c = g[k].attributes.color;
        let min = 1;
        for (let i = 0; i < c.count; i++) min = Math.min(min, c.getX(i));
        return min;
      };
      expect(darkest('b'), style).toBeLessThan(0.4);
      expect(darkest('p'), style).toBe(1);
    }
  });
});

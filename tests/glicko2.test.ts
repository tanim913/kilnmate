import { describe, expect, it } from 'vitest';
import { glicko2Update, previewDeltas, inflateRd } from '../shared/glicko2';

describe('glicko2', () => {
  it('matches the worked example in Glickman (2013)', () => {
    const out = glicko2Update({ rating: 1500, rd: 200, vol: 0.06 }, [
      { opp: { rating: 1400, rd: 30, vol: 0.06 }, score: 1 },
      { opp: { rating: 1550, rd: 100, vol: 0.06 }, score: 0 },
      { opp: { rating: 1700, rd: 300, vol: 0.06 }, score: 0 },
    ]);
    expect(out.rating).toBeCloseTo(1464.06, 1);
    expect(out.rd).toBeCloseTo(151.52, 1);
    expect(out.vol).toBeCloseTo(0.05999, 4);
  });

  it('gives a bigger gain for beating a stronger player and is antisymmetric-ish', () => {
    const me = { rating: 1200, rd: 80, vol: 0.06 };
    const weak = previewDeltas(me, { rating: 1000, rd: 80, vol: 0.06 });
    const strong = previewDeltas(me, { rating: 1500, rd: 80, vol: 0.06 });
    expect(strong.win).toBeGreaterThan(weak.win);
    expect(weak.loss).toBeLessThan(strong.loss);
    expect(previewDeltas(me, me).draw).toBe(0);
  });

  it('inflates RD with inactivity but caps at 350', () => {
    expect(inflateRd(50, 0)).toBe(50);
    expect(inflateRd(50, 30)).toBeGreaterThan(50);
    expect(inflateRd(300, 100000)).toBe(350);
  });
});

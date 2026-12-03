import { describe, expect, it } from 'vitest';
import { glicko2Update } from '../shared/glicko2';

// Same inputs as the plpgsql glicko2() check in the migration test: 1500/200 beats 1400/30.
// SQL result: 1563.56 / 175.40 / 0.059999. Client previews must agree with the server.
describe('Glicko-2 client/server parity', () => {
  it('matches the SQL implementation for a single game', () => {
    const r = glicko2Update({ rating: 1500, rd: 200, vol: 0.06 }, [{ opp: { rating: 1400, rd: 30, vol: 0.06 }, score: 1 }]);
    expect(r.rating).toBeCloseTo(1563.56, 1);
    expect(r.rd).toBeCloseTo(175.4, 1);
  });
});

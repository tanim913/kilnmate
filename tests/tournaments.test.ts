import { describe, expect, it } from 'vitest';
import { clockText, estimateMinutes, formatMinutes, formatScore } from '../src/net/tournaments';

describe('tournament helpers', () => {
  it('formats half points the way crosstables do', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(0.5)).toBe('½');
    expect(formatScore(3.5)).toBe('3½');
    expect(formatScore(4)).toBe('4');
  });

  it('counts down in m:ss and h:mm:ss', () => {
    expect(clockText(272_000)).toBe('4:32');
    expect(clockText(3_872_000)).toBe('1:04:32');
    expect(clockText(-5)).toBe('0:00');
  });

  it('estimates event length from the format', () => {
    expect(estimateMinutes({ kind: 'arena', initial_s: 180, increment_s: 2, duration_min: 45, rounds: null, max_players: null })).toBe(45);
    // 5 rounds of 3+2: each game about 2 × (180 + 80) s × 0.8 plus a short gap.
    expect(estimateMinutes({ kind: 'swiss', initial_s: 180, increment_s: 2, duration_min: null, rounds: 5, max_players: null })).toBe(37);
    // Round robin of 8 plays 7 rounds; of 7 plays 7 (one sits out each round).
    const rr8 = estimateMinutes({ kind: 'roundrobin', initial_s: 300, increment_s: 0, duration_min: null, rounds: null, max_players: 8 });
    const rr7 = estimateMinutes({ kind: 'roundrobin', initial_s: 300, increment_s: 0, duration_min: null, rounds: null, max_players: 7 });
    expect(rr8).toBe(rr7);
    expect(formatMinutes(75)).toBe('1 h 15 min');
    expect(formatMinutes(120)).toBe('2 h');
  });
});

import { describe, expect, it } from 'vitest';
import { categoryOf, deductClock, formatClock, parseTcId, LAG_COMP_MAX_MS } from '../shared/timeControl';

describe('time control', () => {
  it('categorises like chess.com', () => {
    expect(categoryOf({ initial: 60, increment: 0 })).toBe('bullet');
    expect(categoryOf({ initial: 120, increment: 1 })).toBe('bullet');
    expect(categoryOf({ initial: 180, increment: 2 })).toBe('blitz');
    expect(categoryOf({ initial: 600, increment: 0 })).toBe('rapid');
    expect(categoryOf({ initial: 0, increment: 0, days: 3 })).toBe('daily');
  });
  it('parses ids', () => {
    expect(parseTcId('3+2')).toEqual({ initial: 180, increment: 2 });
    expect(parseTcId('d3')?.days).toBe(3);
    expect(parseTcId('nope')).toBeNull();
  });
  it('deducts with capped lag compensation and adds increment', () => {
    expect(deductClock(60000, 5000, 2000, 100)).toEqual({ remaining: 57100, flagged: false });
    expect(deductClock(60000, 5000, 0, 99999).remaining).toBe(60000 - (5000 - LAG_COMP_MAX_MS));
    expect(deductClock(1000, 3000, 2000, 0)).toEqual({ remaining: 0, flagged: true });
  });
  it('formats', () => {
    expect(formatClock(300000)).toBe('5:00');
    expect(formatClock(9500)).toBe('0:09.5');
  });
});

export type TcCategory = 'bullet' | 'blitz' | 'rapid' | 'daily';

export interface TimeControl {
  /** Initial clock in seconds (0 for daily). */
  initial: number;
  /** Increment in seconds. */
  increment: number;
  /** Days per move for correspondence ("daily") games. */
  days?: number;
}

export interface TcPreset {
  id: string;
  label: string;
  tc: TimeControl;
}

export const TC_PRESETS: TcPreset[] = [
  { id: '1+0', label: '1 min', tc: { initial: 60, increment: 0 } },
  { id: '2+1', label: '2 | 1', tc: { initial: 120, increment: 1 } },
  { id: '3+0', label: '3 min', tc: { initial: 180, increment: 0 } },
  { id: '3+2', label: '3 | 2', tc: { initial: 180, increment: 2 } },
  { id: '5+0', label: '5 min', tc: { initial: 300, increment: 0 } },
  { id: '10+0', label: '10 min', tc: { initial: 600, increment: 0 } },
  { id: '15+10', label: '15 | 10', tc: { initial: 900, increment: 10 } },
  { id: '30+0', label: '30 min', tc: { initial: 1800, increment: 0 } },
  { id: 'd1', label: '1 day', tc: { initial: 0, increment: 0, days: 1 } },
  { id: 'd3', label: '3 days', tc: { initial: 0, increment: 0, days: 3 } },
];

/** chess.com-style buckets by estimated duration (initial + 40 × increment). */
export function categoryOf(tc: TimeControl): TcCategory {
  if (tc.days) return 'daily';
  const est = tc.initial + 40 * tc.increment;
  if (est < 180) return 'bullet';
  if (est < 600) return 'blitz';
  return 'rapid';
}

export function tcId(tc: TimeControl): string {
  return tc.days ? `d${tc.days}` : `${tc.initial / 60}+${tc.increment}`;
}

export function tcLabel(tc: TimeControl): string {
  if (tc.days) return `${tc.days} day${tc.days > 1 ? 's' : ''}/move`;
  const mins = tc.initial / 60;
  const m = Number.isInteger(mins) ? String(mins) : mins.toFixed(1);
  return tc.increment ? `${m} | ${tc.increment}` : `${m} min`;
}

export function parseTcId(id: string): TimeControl | null {
  const preset = TC_PRESETS.find((p) => p.id === id);
  if (preset) return preset.tc;
  const d = /^d(\d+)$/.exec(id);
  if (d) return { initial: 0, increment: 0, days: Number(d[1]) };
  const m = /^(\d+(?:\.\d+)?)\+(\d+)$/.exec(id);
  if (m) return { initial: Math.round(Number(m[1]) * 60), increment: Number(m[2]) };
  return null;
}

/** Max lag credited per move (ms). Mirrors the SQL trigger. */
export const LAG_COMP_MAX_MS = 400;

/**
 * Server-side clock deduction for one move. `elapsedMs` is server time between the previous move
 * and this one; `clientLagMs` is the mover's measured round-trip/2 (capped). Returns the mover's new clock.
 */
export function deductClock(
  remainingMs: number,
  elapsedMs: number,
  incrementMs: number,
  clientLagMs: number,
): { remaining: number; flagged: boolean } {
  const credit = Math.max(0, Math.min(LAG_COMP_MAX_MS, clientLagMs));
  const spent = Math.max(0, elapsedMs - credit);
  const left = remainingMs - spent;
  if (left <= 0) return { remaining: 0, flagged: true };
  return { remaining: left + incrementMs, flagged: false };
}

export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped >= 3600_000) {
    const h = Math.floor(clamped / 3600_000);
    const m = Math.floor((clamped % 3600_000) / 60_000);
    return `${h}:${String(m).padStart(2, '0')}h`;
  }
  const totalSec = clamped / 1000;
  if (totalSec < 20) {
    const s = Math.floor(totalSec);
    const tenths = Math.floor((clamped % 1000) / 100);
    return `0:${String(s).padStart(2, '0')}.${tenths}`;
  }
  const m = Math.floor(totalSec / 60);
  const s = Math.floor(totalSec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

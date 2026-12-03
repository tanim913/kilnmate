/** Lichess-style win probability and accuracy formulas (public, documented at lichess.org/page/accuracy). */

/** Win % (0..100) for the side whose POV `cp` is in. Mate scores should be pre-mapped to ±100000. */
export function winPercent(cp: number): number {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** Accuracy (0..100) of one move from the mover's win% before and after. */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  const diff = Math.max(0, winBefore - winAfter);
  const raw = 103.1668 * Math.exp(-0.04354 * diff) - 3.1669 + 1; // +1 uncertainty bonus
  return Math.max(0, Math.min(100, raw));
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
}

/**
 * Game accuracy for one player: average of a volatility-weighted mean and a harmonic mean of the
 * per-move accuracies. `winsWhite` is White's win% at every ply (index 0 = start), `color` the player.
 */
export function gameAccuracy(winsWhite: number[], color: 'w' | 'b', startTurn: 'w' | 'b' = 'w'): number {
  const n = winsWhite.length - 1;
  if (n < 1) return 100;
  const windowSize = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const accs: number[] = [];
  const weights: number[] = [];
  for (let ply = 1; ply <= n; ply++) {
    const moverWhite = startTurn === 'w' ? ply % 2 === 1 : ply % 2 === 0;
    const isMover = (moverWhite && color === 'w') || (!moverWhite && color === 'b');
    if (!isMover) continue;
    const before = color === 'w' ? winsWhite[ply - 1] : 100 - winsWhite[ply - 1];
    const after = color === 'w' ? winsWhite[ply] : 100 - winsWhite[ply];
    accs.push(moveAccuracy(before, after));
    const lo = Math.max(0, ply - windowSize);
    weights.push(Math.max(0.5, Math.min(12, stdev(winsWhite.slice(lo, ply + 1)))));
  }
  if (!accs.length) return 100;
  const wSum = weights.reduce((a, b) => a + b, 0);
  const weighted = accs.reduce((a, x, i) => a + x * weights[i], 0) / wSum;
  const harmonic = accs.length / accs.reduce((a, x) => a + 1 / Math.max(x, 1), 0);
  return Math.max(0, Math.min(100, (weighted + harmonic) / 2));
}

/** Rough performance-rating estimate from accuracy (calibrated to feel like chess.com's "Game Rating"). */
export function estimateRatingFromAccuracy(acc: number): number {
  const table: Array<[number, number]> = [
    [0, 100],
    [40, 400],
    [55, 700],
    [65, 1000],
    [72, 1300],
    [78, 1600],
    [84, 1900],
    [89, 2200],
    [93, 2500],
    [96, 2800],
    [100, 3200],
  ];
  for (let i = 1; i < table.length; i++) {
    const [a0, r0] = table[i - 1];
    const [a1, r1] = table[i];
    if (acc <= a1) return Math.round((r0 + ((acc - a0) / (a1 - a0)) * (r1 - r0)) / 50) * 50;
  }
  return 3200;
}

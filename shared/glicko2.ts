/**
 * Glicko-2 rating system (Glickman, 2013). Ratings update after every game (one-game rating periods,
 * like chess.com). The SQL function `apply_glicko2` in supabase/migrations mirrors this exactly.
 */
export interface Glicko {
  rating: number;
  rd: number;
  vol: number;
}

export interface GlickoResult {
  opp: Glicko;
  /** 1 win, 0.5 draw, 0 loss. */
  score: number;
}

const SCALE = 173.7178;
export const DEFAULT_TAU = 0.5;
export const MIN_RD = 45;
export const MAX_RD = 350;
export const PROVISIONAL_RD = 110;

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu: number, muJ: number, phiJ: number) => 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));

export function glicko2Update(player: Glicko, results: GlickoResult[], tau = DEFAULT_TAU): Glicko {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;

  if (!results.length) {
    const phiStar = Math.sqrt(phi * phi + sigma * sigma);
    return { rating: player.rating, rd: Math.min(MAX_RD, phiStar * SCALE), vol: sigma };
  }

  let vInv = 0;
  let deltaSum = 0;
  for (const r of results) {
    const muJ = (r.opp.rating - 1500) / SCALE;
    const phiJ = r.opp.rd / SCALE;
    const e = E(mu, muJ, phiJ);
    const gj = g(phiJ);
    vInv += gj * gj * e * (1 - e);
    deltaSum += gj * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Volatility via the Illinois algorithm (step 5).
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const num = ex * (delta * delta - phi * phi - v - ex);
    const den = 2 * Math.pow(phi * phi + v + ex, 2);
    return num / den - (x - a) / (tau * tau);
  };
  const EPS = 0.000001;
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  let guard = 0;
  while (Math.abs(B - A) > EPS && guard++ < 100) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
  }
  const sigmaPrime = Math.exp(A / 2);

  const phiStar = Math.sqrt(phi * phi + sigmaPrime * sigmaPrime);
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * deltaSum;

  return {
    rating: muPrime * SCALE + 1500,
    rd: Math.max(MIN_RD, Math.min(MAX_RD, phiPrime * SCALE)),
    vol: sigmaPrime,
  };
}

/** Raises RD for inactivity: `periods` idle rating periods (≈ days). c chosen so 350 is reached after ~3 years idle at RD 50. */
export function inflateRd(rd: number, periods: number, c = 9.5): number {
  return Math.min(MAX_RD, Math.sqrt(rd * rd + c * c * Math.max(0, periods)));
}

/** Rating change preview for a single game (what chess.com shows before the game). */
export function previewDeltas(player: Glicko, opp: Glicko): { win: number; draw: number; loss: number } {
  const d = (score: number) => Math.round(glicko2Update(player, [{ opp, score }]).rating - player.rating);
  return { win: d(1), draw: d(0.5), loss: d(0) };
}

/** Expected score of `a` vs `b` (0..1). */
export function expectedScore(a: Glicko, b: Glicko): number {
  return E((a.rating - 1500) / SCALE, (b.rating - 1500) / SCALE, b.rd / SCALE);
}

export function isProvisional(g: Glicko): boolean {
  return g.rd > PROVISIONAL_RD;
}

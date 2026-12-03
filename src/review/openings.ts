import { positionKey } from '../chess/engine';

export interface OpeningInfo {
  eco: string;
  name: string;
}

let table: Record<string, [string, string, number]> | null = null;
let loading: Promise<void> | null = null;

/** Lazily loads the CC0 Lichess opening table (public/data/openings.json). */
export function loadOpenings(): Promise<void> {
  if (table) return Promise.resolve();
  if (!loading) {
    loading = fetch(`${import.meta.env.BASE_URL}data/openings.json`)
      .then((r) => r.json())
      .then((data) => {
        table = data;
      })
      .catch(() => {
        table = {};
      });
  }
  return loading;
}

export function openingsReady(): boolean {
  return table !== null;
}

export function lookupOpening(fen: string): OpeningInfo | null {
  const hit = table?.[positionKey(fen)];
  return hit ? { eco: hit[0], name: hit[1] } : null;
}

/** Deepest named opening reached along a list of FENs (after each ply). */
export function openingForLine(fens: string[]): OpeningInfo | null {
  let found: OpeningInfo | null = null;
  for (const f of fens) {
    const o = lookupOpening(f);
    if (o) found = o;
  }
  return found;
}

export function isBookPosition(fen: string): boolean {
  return Boolean(table?.[positionKey(fen)]);
}

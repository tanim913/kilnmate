import { signal } from '@preact/signals';
import { glicko2Update, type Glicko } from '../../shared/glicko2';
import { supabase } from '../net/supabase';
import { session, ratings, loadProfile } from '../net/auth';

/** [id, fen, moves (uci, space separated; first move is the opponent's), rating, themes] */
export type PuzzleTuple = [string, string, string, number, string];

export interface Puzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  themes: string[];
}

interface BandInfo {
  min: number;
  max: number;
  file: string;
  count: number;
}

interface PuzzleIndex {
  bands: BandInfo[];
  daily: PuzzleTuple[];
  total: number;
}

const base = `${import.meta.env.BASE_URL}data/puzzles/`;
const index = signal<PuzzleIndex | null>(null);
let indexPromise: Promise<PuzzleIndex | null> | null = null;
const bandCache = new Map<string, Promise<PuzzleTuple[]>>();

export function loadPuzzleIndex(): Promise<PuzzleIndex | null> {
  indexPromise ??= fetch(`${base}index.json`)
    .then((r) => (r.ok ? (r.json() as Promise<PuzzleIndex>) : null))
    .catch(() => null)
    .then((ix) => {
      index.value = ix;
      return ix;
    });
  return indexPromise;
}

function toPuzzle(t: PuzzleTuple): Puzzle {
  return { id: t[0], fen: t[1], moves: t[2].split(' '), rating: t[3], themes: t[4] ? t[4].split(' ') : [] };
}

function loadBand(b: BandInfo): Promise<PuzzleTuple[]> {
  let p = bandCache.get(b.file);
  if (!p) {
    p = fetch(`${base}${b.file}`).then((r) => r.json() as Promise<PuzzleTuple[]>);
    bandCache.set(b.file, p);
  }
  return p;
}

const SEEN_KEY = 'kilnmate.puzzles.seen.v1';
function seen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') as string[]);
  } catch {
    return new Set();
  }
}
export function markSeen(id: string): void {
  const s = [...seen(), id].slice(-4000);
  localStorage.setItem(SEEN_KEY, JSON.stringify(s));
}

/** A puzzle near `target` rating not seen recently, optionally filtered by theme. */
export async function nextPuzzle(target: number, theme?: string): Promise<Puzzle | null> {
  const ix = await loadPuzzleIndex();
  if (!ix) return null;
  const sorted = [...ix.bands].sort((a, b) => Math.abs((a.min + a.max) / 2 - target) - Math.abs((b.min + b.max) / 2 - target));
  const s = seen();
  for (const band of sorted.slice(0, 4)) {
    const all = await loadBand(band);
    const pool = all.filter((t) => !s.has(t[0]) && (!theme || t[4].split(' ').includes(theme)) && Math.abs(t[3] - target) < 250);
    const pick = pool.length ? pool : all.filter((t) => !s.has(t[0]) && (!theme || t[4].split(' ').includes(theme)));
    if (pick.length) return toPuzzle(pick[Math.floor(Math.random() * pick.length)]);
  }
  return null;
}

/** Puzzles for Rush: rising difficulty from ~600. */
export async function rushSequence(count = 60): Promise<Puzzle[]> {
  const out: Puzzle[] = [];
  const used = new Set<string>();
  for (let i = 0; i < count; i++) {
    const target = 600 + i * 45;
    const p = await nextPuzzle(target);
    if (p && !used.has(p.id)) {
      used.add(p.id);
      out.push(p);
    }
  }
  return out;
}

function dayIndex(d = new Date()): number {
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86_400_000);
}

/** Today's puzzle (same for everyone, UTC day). Sync: null until the index has loaded. */
export function dailyPuzzleMeta(): Puzzle | null {
  const ix = index.value;
  if (!ix) {
    void loadPuzzleIndex();
    return null;
  }
  if (!ix.daily.length) return null;
  return toPuzzle(ix.daily[dayIndex() % ix.daily.length]);
}

export function puzzleThemes(): string[] {
  return ['mateIn1', 'mateIn2', 'mateIn3', 'fork', 'pin', 'skewer', 'discoveredAttack', 'hangingPiece', 'sacrifice', 'deflection', 'attraction', 'backRankMate', 'promotion', 'endgame', 'opening', 'middlegame', 'short', 'long'];
}

export const THEME_LABEL: Record<string, string> = {
  mateIn1: 'Mate in 1',
  mateIn2: 'Mate in 2',
  mateIn3: 'Mate in 3',
  fork: 'Fork',
  pin: 'Pin',
  skewer: 'Skewer',
  discoveredAttack: 'Discovered attack',
  hangingPiece: 'Hanging piece',
  sacrifice: 'Sacrifice',
  deflection: 'Deflection',
  attraction: 'Attraction',
  backRankMate: 'Back-rank mate',
  promotion: 'Promotion',
  endgame: 'Endgame',
  opening: 'Opening',
  middlegame: 'Middlegame',
  short: 'Short',
  long: 'Long',
};

// ------------------------------------------------------------------ puzzle rating

const LOCAL_KEY = 'kilnmate.puzzleRating.v1';

export const localPuzzleRating = signal<Glicko>(
  (() => {
    try {
      return (JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null') as Glicko) ?? { rating: 1200, rd: 300, vol: 0.06 };
    } catch {
      return { rating: 1200, rd: 300, vol: 0.06 };
    }
  })(),
);

export function currentPuzzleRating(): number {
  const r = ratings.value.puzzle;
  return Math.round(r ? r.rating : localPuzzleRating.value.rating);
}

/** Records a rated attempt; returns the rating change. */
export async function submitPuzzle(p: Puzzle, solved: boolean): Promise<number> {
  markSeen(p.id);
  if (supabase && session.value) {
    const before = ratings.value.puzzle?.rating ?? 1200;
    const { data, error } = await supabase.rpc('submit_puzzle', { p_puzzle: p.id, p_rating: p.rating, p_solved: solved });
    if (!error) {
      await loadProfile();
      const after = (data as { rating: number } | null)?.rating ?? ratings.value.puzzle?.rating ?? before;
      return Math.round(after - before);
    }
  }
  const me = localPuzzleRating.value;
  const next = glicko2Update(me, [{ opp: { rating: p.rating, rd: 80, vol: 0.06 }, score: solved ? 1 : 0 }]);
  localPuzzleRating.value = next;
  localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
  return Math.round(next.rating - me.rating);
}

const RUSH_KEY = 'kilnmate.rushBest.v1';
export function rushBest(mode: string): number {
  try {
    return (JSON.parse(localStorage.getItem(RUSH_KEY) || '{}') as Record<string, number>)[mode] ?? 0;
  } catch {
    return 0;
  }
}
export async function saveRush(mode: string, score: number): Promise<void> {
  const all = (() => {
    try {
      return JSON.parse(localStorage.getItem(RUSH_KEY) || '{}') as Record<string, number>;
    } catch {
      return {};
    }
  })();
  if (score > (all[mode] ?? 0)) {
    all[mode] = score;
    localStorage.setItem(RUSH_KEY, JSON.stringify(all));
  }
  if (supabase && session.value) await supabase.rpc('submit_rush', { p_mode: mode, p_score: score });
}

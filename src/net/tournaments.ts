import { supabase } from './supabase';
import { tcLabel } from '../../shared/timeControl';

export type TournamentKind = 'arena' | 'swiss' | 'roundrobin';
export type TournamentStatus = 'scheduled' | 'running' | 'finished' | 'cancelled';

export interface Tournament {
  id: string;
  name: string;
  kind: TournamentKind;
  initial_s: number;
  increment_s: number;
  category: string;
  rated: boolean;
  starts_at: string | null;
  ends_at: string | null;
  rounds: number | null;
  current_round: number;
  status: TournamentStatus;
  players_count: number;
  max_players: number | null;
  min_rating: number | null;
  max_rating: number | null;
  duration_min: number | null;
  visibility: 'public' | 'private';
  created_at: string;
  created_by?: string | null;
  description?: string | null;
  announcement?: string | null;
  announced_at?: string | null;
  started_at?: string | null;
  round_started_at?: string | null;
  host_name: string | null;
  /** list_tournaments only */
  hosting?: boolean;
  joined?: boolean;
}

export interface TournamentResult {
  g: string;
  r: number | null;
  c: 'w' | 'b';
  o: string;
  res: 'W' | 'L' | 'D' | '*';
}

export interface Standing {
  rank: number;
  user_id: string;
  username: string;
  avatar_url: string | null;
  rating: number;
  score: number;
  tiebreak: number | null;
  games: number;
  fire: boolean;
  withdrawn: boolean;
  results: TournamentResult[];
}

export interface TournamentGame {
  id: string;
  round: number | null;
  status: 'active' | 'ended' | 'aborted';
  winner: 'w' | 'b' | null;
  end_reason: string | null;
  white: string;
  black: string;
  white_id: string;
  black_id: string;
}

export interface TournamentDetail {
  tournament: Tournament;
  server_now: string;
  is_host: boolean;
  standings: Standing[];
  games: TournamentGame[];
  joined: boolean;
  entered: boolean;
  banned: boolean;
  my_game: string | null;
}

/** What the form sends; the server validates every field. */
export interface TournamentSettings {
  name: string;
  description: string;
  kind: TournamentKind;
  initial_s: number;
  increment_s: number;
  rated: boolean;
  /** ISO time, or '' when the host starts it. */
  starts_at: string;
  duration_min: number | null;
  rounds: number | null;
  visibility: 'public' | 'private';
  max_players: number | null;
  min_rating: number | null;
  max_rating: number | null;
  host_plays?: boolean;
}

export const KIND_LABEL: Record<TournamentKind, string> = { arena: 'Arena', swiss: 'Swiss', roundrobin: 'Round robin' };

export const KIND_INFO: Record<TournamentKind, { line: string; best: string }> = {
  arena: {
    line: 'Play as many games as you can before time runs out. You are paired again the moment a game ends; two wins in a row put you on fire for double points.',
    best: 'Drop-in fun, any number of players',
  },
  swiss: {
    line: 'A fixed number of rounds. Each round everyone plays someone on a similar score, and nobody meets the same opponent twice.',
    best: 'Serious events, 6 to hundreds of players',
  },
  roundrobin: {
    line: 'Everyone plays everyone once. The fairest format there is, for 3 to 16 players.',
    best: 'Clubs, classes and friend groups',
  },
};

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Online play is not connected on this build.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const tournamentsApi = {
  list: () => call<{ server_now: string; tournaments: Tournament[] }>('list_tournaments'),
  get: (id: string) => call<TournamentDetail | null>('get_tournament', { p_tournament: id }),
  create: (s: TournamentSettings) => call<string>('create_tournament', { p: s }),
  update: (id: string, s: Partial<TournamentSettings>) => call<void>('update_tournament', { p_tournament: id, p: s }),
  join: (id: string) => call<void>('join_tournament', { p_tournament: id }),
  leave: (id: string) => call<void>('leave_tournament', { p_tournament: id }),
  start: (id: string) => call<void>('start_tournament', { p_tournament: id }),
  end: (id: string) => call<void>('end_tournament', { p_tournament: id }),
  remove: (id: string, user: string) => call<void>('remove_tournament_player', { p_tournament: id, p_user: user }),
  announce: (id: string, text: string) => call<void>('announce_tournament', { p_tournament: id, p_text: text }),
  arenaPair: (id: string) => call<string | null>('arena_pair', { p_tournament: id }),
};

export function tournamentTc(t: Pick<Tournament, 'initial_s' | 'increment_s'>): string {
  return tcLabel({ initial: t.initial_s, increment: t.increment_s });
}

/** Rough length of one game: both clocks over a 40-move game, as chess.com estimates it. */
export function gameMinutes(initial: number, increment: number): number {
  return (2 * (initial + 40 * increment)) / 60;
}

/** Expected length of the whole event in minutes. */
export function estimateMinutes(s: Pick<TournamentSettings, 'kind' | 'initial_s' | 'increment_s' | 'duration_min' | 'rounds' | 'max_players'>): number {
  if (s.kind === 'arena') return s.duration_min ?? 30;
  const rounds = s.kind === 'swiss' ? s.rounds ?? 5 : Math.max(2, (s.max_players ?? 10) - ((s.max_players ?? 10) % 2 === 0 ? 1 : 0));
  // Most games end before both flags fall; allow a short gap between rounds.
  return Math.round(rounds * (gameMinutes(s.initial_s, s.increment_s) * 0.8 + 0.5));
}

export function formatMinutes(min: number): string {
  if (min < 60) return `${Math.max(1, Math.round(min))} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "04:32" or "1:04:32" from milliseconds. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return h ? `${h}:${mm}:${String(sec).padStart(2, '0')}` : `${mm}:${String(sec).padStart(2, '0')}`;
}

export function formatScore(n: number): string {
  const whole = Math.floor(n);
  const half = n - whole >= 0.5;
  return half ? (whole ? `${whole}½` : '½') : String(whole);
}

export function tournamentUrl(id: string): string {
  return `${location.origin}${location.pathname}#/tournament/${id}`;
}

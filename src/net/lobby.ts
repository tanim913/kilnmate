import { effect, signal } from '@preact/signals';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { session, userId } from './auth';
import { navigate } from '../app/router';
import { toast } from '../app/store';
import { playSound } from '../audio/sound';
import type { TimeControl } from '../../shared/timeControl';

export interface MatchmakingState {
  searching: boolean;
  since: number;
  tc: TimeControl | null;
  rated: boolean;
  /** Current rating window (server widens it with wait time). */
  range: number | null;
}

export const matchmaking = signal<MatchmakingState>({ searching: false, since: 0, tc: null, rated: true, range: null });
export const liveCounts = signal<{ online: number; playing: number } | null>(null);

let seekTimer = 0;
let userChannel: RealtimeChannel | null = null;

function foundGame(id: string): void {
  window.clearInterval(seekTimer);
  matchmaking.value = { ...matchmaking.value, searching: false, range: null };
  playSound('start');
  navigate(`/game/${id}`);
}

/** One seek round-trip: refreshes our seek (heartbeat) and tries to pair. */
async function seekOnce(): Promise<void> {
  const m = matchmaking.value;
  if (!supabase || !m.searching || !m.tc) return;
  const { data, error } = await supabase.rpc('seek', {
    p_initial: m.tc.initial,
    p_increment: m.tc.increment,
    p_days: m.tc.days ?? null,
    p_rated: m.rated,
  });
  if (error) {
    toast(`Matchmaking: ${error.message}`, 'error');
    void cancelSeek();
    return;
  }
  const res = data as { game_id: string | null; range: number | null } | null;
  if (res?.game_id) foundGame(res.game_id);
  else if (matchmaking.value.searching) matchmaking.value = { ...matchmaking.value, range: res?.range ?? null };
}

export async function startSeek(tc: TimeControl, rated: boolean): Promise<void> {
  if (!supabase || !session.value) return;
  ensureUserChannel();
  matchmaking.value = { searching: true, since: Date.now(), tc, rated, range: null };
  await seekOnce();
  window.clearInterval(seekTimer);
  seekTimer = window.setInterval(() => void seekOnce(), 3000);
}

export async function cancelSeek(): Promise<void> {
  window.clearInterval(seekTimer);
  matchmaking.value = { ...matchmaking.value, searching: false, range: null };
  if (supabase && session.value) await supabase.rpc('cancel_seek');
}

/** Creates an invite link and copies it. Returns the challenge code. */
export async function createChallengeLink(tc: TimeControl, rated: boolean, color: 'w' | 'b' | 'random'): Promise<string | null> {
  if (!supabase) return null;
  ensureUserChannel();
  const { data, error } = await supabase.rpc('create_challenge', {
    p_initial: tc.initial,
    p_increment: tc.increment,
    p_days: tc.days ?? null,
    p_rated: rated,
    p_color: color,
  });
  if (error) {
    toast(`Could not create the challenge: ${error.message}`, 'error');
    return null;
  }
  const code = data as string;
  const url = `${location.origin}${location.pathname}#/challenge/${code}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Invite link copied. Send it to a friend; the game opens when they accept.', 'success', undefined, 7000);
  } catch {
    toast(`Invite link: ${url}`, 'info', undefined, 12000);
  }
  navigate(`/challenge/${code}`);
  return code;
}

/** Private per-user topic: match found, challenge accepted, tournament pairing, notifications. */
export function ensureUserChannel(): void {
  const uid = userId.value;
  if (!supabase || !uid || userChannel) return;
  userChannel = supabase.channel(`user:${uid}`, { config: { private: true } });
  userChannel
    .on('broadcast', { event: 'game_start' }, ({ payload }) => {
      const id = (payload as { game_id: string }).game_id;
      if (location.hash.includes(id)) return;
      if (matchmaking.value.searching) foundGame(id);
      else {
        playSound('notify');
        toast('Your game is ready.', 'success', { label: 'Open', run: () => navigate(`/game/${id}`) }, 15000);
        if ((payload as { auto?: boolean }).auto) navigate(`/game/${id}`);
      }
    })
    .on('broadcast', { event: 'notify' }, ({ payload }) => {
      const p = payload as { text: string; href?: string };
      playSound('notify');
      toast(p.text, 'info', p.href ? { label: 'Open', run: () => navigate(p.href!) } : undefined, 9000);
    })
    .subscribe();
}

export function dropUserChannel(): void {
  if (userChannel && supabase) void supabase.removeChannel(userChannel);
  userChannel = null;
}

let countsTimer = 0;
let heartbeatTimer = 0;
export function startPresenceLoops(): void {
  if (!supabase) return;
  const refresh = async () => {
    if (document.hidden) return;
    const { data } = await supabase!.rpc('live_counts');
    if (data) liveCounts.value = data as { online: number; playing: number };
  };
  void refresh();
  window.clearInterval(countsTimer);
  countsTimer = window.setInterval(() => void refresh(), 30_000);
  const beat = async () => {
    if (session.value && !document.hidden) await supabase!.rpc('heartbeat');
  };
  window.clearInterval(heartbeatTimer);
  heartbeatTimer = window.setInterval(() => void beat(), 60_000);
  // The session is restored asynchronously: mark ourselves online the moment it appears,
  // then refresh the counts so the lobby includes us.
  let lastUser: string | null = null;
  effect(() => {
    const uid = session.value?.user.id ?? null;
    if (uid && uid !== lastUser) void beat().then(refresh);
    lastUser = uid;
  });
}

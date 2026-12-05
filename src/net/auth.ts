import { computed, signal } from '@preact/signals';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { toast } from '../app/store';
import { migrateSettings, settings, settingsSyncHook } from '../app/settings';
import type { TcCategory } from '../../shared/timeControl';

export interface RatingRow {
  category: TcCategory | 'puzzle';
  rating: number;
  rd: number;
  vol: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  best: number;
}

export interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  country: string | null;
  role: 'player' | 'admin';
  bio: string | null;
  settings: Record<string, unknown> | null;
  created_at: string;
  onboarded: boolean;
  streak_days: number;
}

export const session = signal<Session | null>(null);
export const profile = signal<Profile | null>(null);
export const ratings = signal<Partial<Record<RatingRow['category'], RatingRow>>>({});
export const authReady = signal(!supabase);
export const isAdmin = computed(() => profile.value?.role === 'admin');
export const userId = computed(() => session.value?.user.id ?? null);

export async function loadProfile(): Promise<void> {
  const uid = session.value?.user.id;
  if (!supabase || !uid) {
    profile.value = null;
    ratings.value = {};
    return;
  }
  const [{ data: p }, { data: r }] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
    supabase.from('ratings').select('*').eq('user_id', uid),
  ]);
  profile.value = (p as Profile) ?? null;
  const map: Partial<Record<RatingRow['category'], RatingRow>> = {};
  for (const row of (r ?? []) as RatingRow[]) map[row.category] = row;
  ratings.value = map;
  // Adopt server-side settings on first load of this device.
  const remote = (p as Profile | null)?.settings;
  if (remote && Object.keys(remote).length && !localStorage.getItem('kilnmate.settings.synced')) {
    settings.value = { ...settings.value, ...migrateSettings(remote as Partial<typeof settings.value>) };
    localStorage.setItem('kilnmate.settings.synced', '1');
  }
}

export function initAuth(): void {
  if (!supabase) return;
  void supabase.auth.getSession().then(({ data }) => {
    session.value = data.session;
    authReady.value = true;
    void loadProfile();
  });
  supabase.auth.onAuthStateChange((_event, s) => {
    const changed = s?.user.id !== session.value?.user.id;
    session.value = s;
    if (changed) void loadProfile();
  });
  // Push settings to the profile (debounced).
  let t = 0;
  settingsSyncHook.push = (s) => {
    window.clearTimeout(t);
    t = window.setTimeout(() => {
      const uid = session.value?.user.id;
      if (uid && supabase) void supabase.from('profiles').update({ settings: s }).eq('id', uid);
    }, 1500);
  };
}

export async function signInWithGoogle(): Promise<void> {
  if (!supabase) {
    toast('Online play is not configured on this build yet.', 'error');
    return;
  }
  const redirectTo = `${location.origin}${location.pathname}${location.hash || '#/'}`;
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
  if (error) toast(`Sign-in failed: ${error.message}`, 'error');
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut();
  session.value = null;
  profile.value = null;
  ratings.value = {};
}

/** Deletes the signed-in account on the server, then clears the local session. */
export async function deleteAccount(): Promise<boolean> {
  if (!supabase || !session.value) return false;
  const { error } = await supabase.rpc('delete_my_account');
  if (error) {
    toast(`Could not delete your account: ${error.message}`, 'error');
    return false;
  }
  // The user row is gone, so only the local session needs clearing.
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  session.value = null;
  profile.value = null;
  ratings.value = {};
  toast('Your account has been deleted.', 'success');
  return true;
}

export function ratingFor(cat: RatingRow['category']): RatingRow | null {
  return ratings.value[cat] ?? null;
}

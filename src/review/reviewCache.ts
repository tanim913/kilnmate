import type { GameReview } from './analyzeGame';
import { supabase } from '../net/supabase';
import { session } from '../net/auth';

const KEY = 'kilnmate.reviews.v1';
const MAX = 20;

type Store = Record<string, { at: number; review: GameReview }>;

function read(): Store {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as Store;
  } catch {
    return {};
  }
}

export async function getCachedReview(key: string, remoteId?: string): Promise<GameReview | null> {
  const local = read()[key]?.review;
  if (local) return local;
  if (remoteId && supabase) {
    const { data } = await supabase.from('game_analysis').select('review').eq('game_id', remoteId).maybeSingle();
    if (data?.review) return data.review as GameReview;
  }
  return null;
}

export function putCachedReview(key: string, review: GameReview, remoteId?: string): void {
  const s = read();
  s[key] = { at: Date.now(), review };
  const keys = Object.keys(s).sort((a, b) => s[b].at - s[a].at);
  for (const k of keys.slice(MAX)) delete s[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* quota: ignore */
  }
  if (remoteId && supabase && session.value) {
    void supabase.from('game_analysis').upsert({ game_id: remoteId, depth: review.depth, review });
  }
}

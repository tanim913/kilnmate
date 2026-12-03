import { signal } from '@preact/signals';
import type { Color } from 'chess.js';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { loadProfile, userId } from './auth';
import { game, type GameDriver, type PlayerInfo } from '../game/GameController';
import { ChessMatchEngine, START_FEN, type EndReason, type GameResult } from '../chess/engine';
import { toast } from '../app/store';
import { playSound } from '../audio/sound';
import { saveLocalGame } from '../game/archive';
import { tcId } from '../../shared/timeControl';

/** Row shape of public.games (see supabase/migrations). */
export interface GameRow {
  id: string;
  white_id: string;
  black_id: string;
  status: 'active' | 'ended' | 'aborted';
  initial_s: number;
  increment_s: number;
  days: number | null;
  category: string;
  rated: boolean;
  start_fen: string | null;
  moves: string[];
  ply: number;
  white_ms: number;
  black_ms: number;
  turn_started_at: string | null;
  server_now?: string;
  winner: Color | null;
  end_reason: EndReason | null;
  white_rating: number | null;
  black_rating: number | null;
  white_delta: number | null;
  black_delta: number | null;
  draw_offer: Color | null;
  takeback_offer: Color | null;
  rematch_offer: Color | null;
  rematch_game: string | null;
  tournament_id: string | null;
  created_at: string;
}

interface PublicProfile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  country: string | null;
}

export interface ChatLine {
  by: Color | 'system';
  text: string;
  at: number;
}

export interface OnlineState {
  gameId: string;
  row: GameRow;
  me: Color | null;
  chat: ChatLine[];
  opponentOnline: boolean;
  syncing: boolean;
  error: string | null;
}

export const online = signal<OnlineState | null>(null);
/** Id of the last online game opened (for the lobby's Resume button). */
export const lastOnlineGame = { id: '' };
export const chatMuted = signal(localStorage.getItem('kilnmate.chatMuted') === '1');

const QUICK_CHAT = ['Good luck!', 'Have fun!', 'Nice move', 'Oops', 'Thanks', 'Good game', 'Well played', 'Rematch?'];
export { QUICK_CHAT };

function resultOf(row: GameRow): GameResult | null {
  if (row.status === 'aborted') return { winner: null, reason: 'abort' };
  if (row.status !== 'ended' || !row.end_reason) return null;
  return { winner: row.winner, reason: row.end_reason };
}

/** Server time skew estimate (serverNow - Date.now()). */
let skew = 0;

function clocksFromRow(row: GameRow): { w: number; b: number; running: Color | null } {
  let w = row.white_ms;
  let b = row.black_ms;
  const turn: Color = row.ply % 2 === 0 ? (startTurn(row) === 'w' ? 'w' : 'b') : startTurn(row) === 'w' ? 'b' : 'w';
  const running = row.status === 'active' && row.turn_started_at && row.ply >= 2 ? turn : null;
  if (running && row.turn_started_at) {
    const elapsed = Date.now() + skew - Date.parse(row.turn_started_at);
    if (running === 'w') w -= elapsed;
    else b -= elapsed;
  }
  return { w: Math.max(0, w), b: Math.max(0, b), running };
}

function startTurn(row: GameRow): Color {
  const fen = row.start_fen || START_FEN;
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

async function fetchRow(id: string): Promise<GameRow | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_game', { p_game: id });
  if (error || !data) return null;
  const row = data as GameRow;
  if (row.server_now) skew = Date.parse(row.server_now) - Date.now();
  return row;
}

async function fetchPlayers(row: GameRow): Promise<{ w: PlayerInfo; b: PlayerInfo }> {
  const { data } = await supabase!.from('profiles').select('id,username,display_name,avatar_url,country').in('id', [row.white_id, row.black_id]);
  const by = new Map(((data ?? []) as PublicProfile[]).map((p) => [p.id, p]));
  const mk = (id: string, rating: number | null): PlayerInfo => {
    const p = by.get(id);
    return { id, name: p?.username ?? 'player', avatar: p?.avatar_url ?? undefined, country: p?.country ?? undefined, rating: rating ?? undefined };
  };
  return { w: mk(row.white_id, row.white_rating), b: mk(row.black_id, row.black_rating) };
}

let channel: RealtimeChannel | null = null;
let chatChannel: RealtimeChannel | null = null;
let flagTimer = 0;
let verifying = false;

function patchRow(p: Partial<GameRow>): void {
  const s = online.value;
  if (!s) return;
  online.value = { ...s, row: { ...s.row, ...p } };
}

function pushChat(line: ChatLine): void {
  const s = online.value;
  if (!s) return;
  online.value = { ...s, chat: [...s.chat.slice(-80), line] };
}

/** Asks the server to replay the game and settle it (rule endings, illegal moves). */
async function verify(): Promise<void> {
  const s = online.value;
  if (!supabase || !s || verifying) return;
  verifying = true;
  try {
    const { error } = await supabase.functions.invoke('verify-game', { body: { game_id: s.gameId } });
    if (error) toast(`Could not verify the game end: ${error.message}`, 'error');
  } finally {
    verifying = false;
  }
}

function applyEnd(row: GameRow): void {
  const r = resultOf(row);
  if (!r) return;
  patchRow(row);
  if (!game.result.value) game.finish(r);
  game.players.value = {
    w: { ...game.players.value.w, rating: row.white_rating ?? game.players.value.w.rating },
    b: { ...game.players.value.b, rating: row.black_rating ?? game.players.value.b.rating },
  };
  window.clearInterval(flagTimer);
  const me = online.value?.me;
  if (me) {
    saveLocalGame({
      id: `online-${row.id}`,
      remoteId: row.id,
      kind: 'online',
      date: new Date().toISOString(),
      startFen: row.start_fen || START_FEN,
      moves: game.engine.getUciMoves(),
      players: game.players.value,
      result: r,
      userColor: me,
      tc: tcId({ initial: row.initial_s, increment: row.increment_s, days: row.days ?? undefined }),
    });
    void loadProfile();
  }
}

/** Reconciles local state with the authoritative row (join, reconnect, error). */
async function resync(): Promise<void> {
  const s = online.value;
  if (!s) return;
  const row = await fetchRow(s.gameId);
  if (!row) return;
  const local = game.engine.getUciMoves();
  const same = row.moves.length >= local.length && local.every((m, i) => row.moves[i] === m);
  if (!same) {
    game.engine.loadMoves(row.start_fen || START_FEN, row.moves);
    game.version.value++;
  } else {
    for (const m of row.moves.slice(local.length)) game.applyUci(m, { silent: false });
  }
  patchRow(row);
  const c = clocksFromRow(row);
  game.setClocks(c.w, c.b, c.running);
  if (row.status !== 'active') applyEnd(row);
}

function onRemoteMove(p: { ply: number; uci: string; white_ms: number; black_ms: number; turn_started_at: string; by: string }): void {
  const s = online.value;
  if (!s) return;
  if (p.ply <= game.engine.ply) {
    // Our own move echoed back (or a duplicate): just take the server clocks.
    if (p.ply === game.engine.ply) {
      patchRow({ ply: p.ply, white_ms: p.white_ms, black_ms: p.black_ms, turn_started_at: p.turn_started_at, draw_offer: null, takeback_offer: null });
      const c = clocksFromRow(online.value!.row);
      game.setClocks(c.w, c.b, c.running);
    }
    return;
  }
  if (p.ply !== game.engine.ply + 1) {
    void resync();
    return;
  }
  const probe = new ChessMatchEngine(game.engine.getFen());
  const m = { from: p.uci.slice(0, 2), to: p.uci.slice(2, 4) };
  if (!probe.isLegal(m.from as never, m.to as never)) {
    // The opponent sent an illegal move: the server replays and forfeits them.
    void verify();
    return;
  }
  game.applyUci(p.uci);
  patchRow({ ply: p.ply, white_ms: p.white_ms, black_ms: p.black_ms, turn_started_at: p.turn_started_at, draw_offer: null, takeback_offer: null });
  const c = clocksFromRow(online.value!.row);
  game.setClocks(c.w, c.b, c.running);
  if (game.engine.ruleResult()) void verify();
}

function subscribe(id: string): void {
  if (!supabase) return;
  channel = supabase.channel(`game:${id}`, { config: { private: true, presence: { key: userId.value ?? 'spectator' } } });
  channel
    .on('broadcast', { event: 'move' }, ({ payload }) => onRemoteMove(payload as never))
    .on('broadcast', { event: 'end' }, () => void resync())
    .on('broadcast', { event: 'offer' }, ({ payload }) => {
      const p = payload as { kind: 'draw' | 'takeback' | 'rematch'; by: Color | null; declined?: boolean; game_id?: string };
      const me = online.value?.me;
      if (p.kind === 'draw') patchRow({ draw_offer: p.by });
      if (p.kind === 'takeback') {
        patchRow({ takeback_offer: p.by });
        if (!p.by && !p.declined) void resync();
      }
      if (p.kind === 'rematch') {
        patchRow({ rematch_offer: p.by, rematch_game: p.game_id ?? null });
        if (p.game_id) {
          location.hash = `#/game/${p.game_id}`;
          return;
        }
      }
      if (p.by && p.by !== me) {
        playSound('notify');
        pushChat({ by: 'system', text: `${p.by === 'w' ? 'White' : 'Black'} offers a ${p.kind}.`, at: Date.now() });
      } else if (p.declined) pushChat({ by: 'system', text: `${p.kind[0].toUpperCase()}${p.kind.slice(1)} offer declined.`, at: Date.now() });
    })
    .on('presence', { event: 'sync' }, () => {
      const s = online.value;
      if (!s || !s.me || !channel) return;
      const oppId = s.me === 'w' ? s.row.black_id : s.row.white_id;
      const present = Object.keys(channel.presenceState()).includes(oppId);
      if (present !== s.opponentOnline) online.value = { ...s, opponentOnline: present };
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel?.track({ at: Date.now() });
        void resync();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        online.value = online.value ? { ...online.value, error: 'Connection trouble. Reconnecting…' } : null;
      }
    });
  // Player chat lives on its own topic that only the two players can read or write.
  if (online.value?.me) {
    chatChannel = supabase.channel(`chat:${id}`, { config: { private: true } });
    chatChannel
      .on('broadcast', { event: 'chat' }, ({ payload }) => {
        const p = payload as { by: Color; text: string };
        // Own messages are not echoed back, so anything claiming to be from us is forged.
        if ((p.by !== 'w' && p.by !== 'b') || p.by === online.value?.me) return;
        if (chatMuted.value && p.by !== online.value?.me) return;
        pushChat({ by: p.by, text: String(p.text).slice(0, 140), at: Date.now() });
      })
      .subscribe();
  }
}

function onlineDriver(gameId: string, me: Color | null): GameDriver {
  return {
    kind: me ? 'online' : 'spectate',
    ownsClock: true,
    canMove: (c) => Boolean(me && c === me && online.value?.row.status === 'active'),
    canPremove: (c) => Boolean(me && c === me),
    onUserMove: (rec) => {
      const lagStart = performance.now();
      void supabase!
        .rpc('play_move', { p_game: gameId, p_ply: rec.ply, p_uci: rec.uci, p_fen: rec.fenAfter })
        .then(({ data, error }) => {
          if (error) {
            toast(`Move rejected: ${error.message}`, 'error');
            void resync();
            return;
          }
          const r = data as { white_ms: number; black_ms: number; turn_started_at: string; server_now: string; flagged?: boolean };
          if (r.flagged) {
            void resync();
            return;
          }
          const rtt = performance.now() - lagStart;
          skew = Date.parse(r.server_now) - Date.now() + rtt / 2;
          patchRow({ ply: rec.ply, white_ms: r.white_ms, black_ms: r.black_ms, turn_started_at: r.turn_started_at, draw_offer: null, takeback_offer: null });
          const c = clocksFromRow(online.value!.row);
          game.setClocks(c.w, c.b, c.running);
          if (game.engine.ruleResult()) void verify();
        });
    },
    detach: () => {
      window.clearInterval(flagTimer);
      if (channel && supabase) void supabase.removeChannel(channel);
      if (chatChannel && supabase) void supabase.removeChannel(chatChannel);
      channel = null;
      chatChannel = null;
    },
  };
}

/** Opens game `id`: as a player if we are in it, otherwise as a spectator. */
export async function openOnlineGame(id: string): Promise<boolean> {
  if (!supabase) return false;
  const row = await fetchRow(id);
  if (!row) return false;
  const uid = userId.value;
  const me: Color | null = uid === row.white_id ? 'w' : uid === row.black_id ? 'b' : null;
  const players = await fetchPlayers(row);
  online.value = { gameId: id, row, me, chat: [], opponentOnline: true, syncing: false, error: null };
  lastOnlineGame.id = id;
  const driver = onlineDriver(id, me);
  const clockMs = row.days ? row.days * 86_400_000 : row.initial_s * 1000;
  game.start({
    driver,
    fen: row.start_fen || START_FEN,
    uciMoves: row.moves,
    players,
    userColor: me,
    clock: { initialMs: clockMs, incrementMs: row.increment_s * 1000 },
    title: `${row.rated ? 'Rated' : 'Casual'} ${row.category}`,
    orientation: me ?? 'w',
  });
  const c = clocksFromRow(row);
  game.setClocks(c.w, c.b, c.running);
  if (row.status !== 'active') applyEnd(row);
  subscribe(id);
  // Flag watcher: when the side to move runs out on the server clock, ask the server to rule it.
  window.clearInterval(flagTimer);
  let claimed = 0;
  flagTimer = window.setInterval(() => {
    const s = online.value;
    if (!s || s.row.status !== 'active' || game.result.value) return;
    const c2 = clocksFromRow(s.row);
    if (c2.running && c2[c2.running] <= 0 && Date.now() - claimed > 2500) {
      claimed = Date.now();
      void supabase!.rpc('claim_timeout', { p_game: id }).then(() => resync());
    }
  }, 250);
  return true;
}

async function rpc(name: string, args: Record<string, unknown>): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.rpc(name, args);
  if (error) {
    toast(error.message, 'error');
    return false;
  }
  return true;
}

export const onlineActions = {
  resign: () => rpc('resign', { p_game: online.value!.gameId }).then(() => resync()),
  abort: () => rpc('abort_game', { p_game: online.value!.gameId }).then(() => resync()),
  offerDraw: () => rpc('offer_draw', { p_game: online.value!.gameId }),
  respondDraw: (accept: boolean) => rpc('respond_draw', { p_game: online.value!.gameId, p_accept: accept }).then(() => resync()),
  offerTakeback: () => rpc('offer_takeback', { p_game: online.value!.gameId }),
  respondTakeback: (accept: boolean) => rpc('respond_takeback', { p_game: online.value!.gameId, p_accept: accept }).then(() => resync()),
  rematch: async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc('offer_rematch', { p_game: online.value!.gameId });
    if (error) toast(error.message, 'error');
    else if (data) location.hash = `#/game/${data as string}`;
    else toast('Rematch offered.');
  },
  sendChat: (text: string) => {
    const s = online.value;
    if (!s?.me || !chatChannel) return;
    const clean = text.trim().slice(0, 140);
    if (!clean) return;
    void chatChannel.send({ type: 'broadcast', event: 'chat', payload: { by: s.me, text: clean } });
    pushChat({ by: s.me, text: clean, at: Date.now() });
  },
  toggleMute: () => {
    chatMuted.value = !chatMuted.value;
    localStorage.setItem('kilnmate.chatMuted', chatMuted.value ? '1' : '');
  },
};

export function closeOnlineGame(): void {
  if (game.driver?.kind === 'online' || game.driver?.kind === 'spectate') game.stop();
  online.value = null;
}

export interface GameListItem {
  id: string;
  white: string;
  black: string;
  white_rating: number | null;
  black_rating: number | null;
  category: string;
  initial_s: number;
  increment_s: number;
  ply: number;
  fen: string | null;
}

/** Top live games for the Watch page. */
export async function listLiveGames(): Promise<GameListItem[]> {
  if (!supabase) return [];
  const { data } = await supabase.rpc('live_games', { p_limit: 24 });
  return (data ?? []) as GameListItem[];
}

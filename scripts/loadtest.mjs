// Load test: N concurrent online games between throwaway accounts.
//
//   node scripts/loadtest.mjs --games 25 --plies 40 --think 600
//   node scripts/loadtest.mjs --cleanup
//
// Reads SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY from the environment
// or from .env.loadtest.local (gitignored). Needs the Email auth provider switched on while it runs,
// because each bot signs in with a password; switch it off again afterwards.
//
// Each game: challenge link → accept → both players subscribe to the private game topic → random
// legal moves at a human-ish pace → resign (or verify-game on a rule ending). Reports play_move
// round-trip and move broadcast latency percentiles and error counts. Test accounts are recorded
// in scripts/.loadtest-<run>.json so --cleanup can delete their games and users.

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { Chess } from 'chess.js';

const args = Object.fromEntries(
  process.argv.slice(2).map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? true : all[i + 1]] : null)).filter(Boolean),
);
const GAMES = Number(args.games ?? 10);
const PLIES = Number(args.plies ?? 40);
const THINK = Number(args.think ?? 600);

function loadEnv() {
  const file = path.resolve('.env.loadtest.local');
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  const need = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const missing = need.filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(`missing ${missing.join(', ')} (set them in .env.loadtest.local)`);
    process.exit(1);
  }
  return { url: process.env.SUPABASE_URL, anon: process.env.SUPABASE_PUBLISHABLE_KEY, service: process.env.SUPABASE_SERVICE_ROLE_KEY };
}

const env = loadEnv();
const admin = createClient(env.url, env.service, { auth: { persistSession: false, autoRefreshToken: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms) => ms * (0.5 + Math.random());

function pct(list, p) {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
}

async function cleanup() {
  const files = fs.readdirSync('scripts').filter((f) => /^\.loadtest-.*\.json$/.test(f));
  if (!files.length) return console.log('nothing to clean up');
  for (const f of files) {
    const { users } = JSON.parse(fs.readFileSync(path.join('scripts', f), 'utf8'));
    const ids = users.map((u) => u.id);
    // Challenges point at the games they started: they go first, or the games can't be deleted.
    const { error: chErr } = await admin.from('challenges').delete().in('creator_id', ids);
    if (chErr) console.error(`delete challenges: ${chErr.message}`);
    for (const col of ['white_id', 'black_id']) {
      const { error } = await admin.from('games').delete().in(col, ids);
      if (error) console.error(`delete games (${col}): ${error.message}`);
    }
    let removed = 0;
    for (const id of ids) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) console.error(`delete user ${id}: ${error.message}`);
      else removed++;
    }
    // Keep the record when something failed, so --cleanup can be run again.
    if (removed === ids.length) fs.unlinkSync(path.join('scripts', f));
    console.log(`${f}: removed ${removed}/${ids.length} users and their games`);
  }
  await admin.rpc('refresh_leaderboard').then(() => {}, () => {});
}

async function makeUsers(run, count) {
  const users = [];
  const record = path.join('scripts', `.loadtest-${run}.json`);
  for (let i = 0; i < count; i++) {
    const email = `loadtest-${run}-${i}@example.com`;
    const password = `lt-${crypto.randomUUID()}`;
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw new Error(`createUser: ${error.message}`);
    users.push({ id: data.user.id, email, password });
    fs.writeFileSync(record, JSON.stringify({ run, users: users.map(({ id, email }) => ({ id, email })) }, null, 2));
  }
  return users;
}

async function signIn(u, i, run) {
  const client = createClient(env.url, env.anon, { auth: { persistSession: false, autoRefreshToken: false } });
  // Supabase caps sign-ins per IP (about 30 per 5 minutes): wait out the window instead of failing.
  let data, error;
  for (let attempt = 0; ; attempt++) {
    ({ data, error } = await client.auth.signInWithPassword({ email: u.email, password: u.password }));
    if (!error || !/rate limit/i.test(error.message) || attempt >= 20) break;
    if (attempt === 0) process.stdout.write(`\n  sign-in rate limit after ${i} players; waiting for the window to reopen…`);
    await sleep(30_000);
  }
  if (error) throw new Error(`signIn: ${error.message} (is the Email provider switched on?)`);
  client.realtime.setAuth(data.session.access_token);
  const { error: e2 } = await client.rpc('complete_onboarding', { p_username: `lt${run.slice(-6)}_${i}`, p_rating: 1200 });
  if (e2) throw new Error(`onboarding: ${e2.message}`);
  return { ...u, client };
}

const stats = { rpc: [], broadcast: [], errors: {}, moves: 0, games: 0, finished: 0 };
const err = (k) => (stats.errors[k] = (stats.errors[k] ?? 0) + 1);

async function playGame(a, b) {
  const code = (await a.client.rpc('create_challenge', { p_initial: 300, p_increment: 3, p_days: null, p_rated: true, p_color: 'w' })).data;
  if (!code) return err('create_challenge');
  const { data: gameId, error } = await b.client.rpc('accept_challenge', { p_code: code });
  if (error || !gameId) return err('accept_challenge');
  stats.games++;

  const chess = new Chess();
  const sentAt = new Map();
  let ended = false;
  const players = { w: a, b };
  const channels = [];

  const turnDone = new Map(); // ply -> resolver, fired when the opponent sees the move
  for (const [color, p] of Object.entries(players)) {
    const ch = p.client.channel(`game:${gameId}`, { config: { private: true } });
    ch.on('broadcast', { event: 'move' }, ({ payload }) => {
      const t = sentAt.get(payload.ply);
      const moverColor = payload.ply % 2 === 1 ? 'w' : 'b';
      if (t && moverColor !== color) {
        stats.broadcast.push(performance.now() - t);
        turnDone.get(payload.ply)?.();
      }
    });
    ch.on('broadcast', { event: 'end' }, () => (ended = true));
    await new Promise((resolve) => ch.subscribe((s) => (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') && resolve(s)));
    channels.push([p.client, ch]);
  }

  for (let ply = 1; ply <= PLIES && !ended; ply++) {
    const mover = players[chess.turn()];
    const moves = chess.moves({ verbose: true });
    if (!moves.length) break;
    const m = moves[Math.floor(Math.random() * moves.length)];
    chess.move(m);
    const uci = m.from + m.to + (m.promotion ?? '');
    await sleep(jitter(THINK));
    const seen = new Promise((r) => {
      turnDone.set(ply, r);
      setTimeout(r, 5000);
    });
    const t0 = performance.now();
    sentAt.set(ply, t0);
    const { data, error: e } = await mover.client.rpc('play_move', { p_game: gameId, p_ply: ply, p_uci: uci, p_fen: chess.fen() });
    stats.rpc.push(performance.now() - t0);
    if (e) {
      err(`play_move: ${e.message.slice(0, 60)}`);
      break;
    }
    if (data?.flagged) {
      ended = true;
      break;
    }
    stats.moves++;
    await seen;
    if (chess.isGameOver()) {
      const { error: ve } = await mover.client.functions.invoke('verify-game', { body: { game_id: gameId } });
      if (ve) err(`verify-game: ${ve.message.slice(0, 60)}`);
      ended = true;
    }
  }
  if (!ended) {
    const { error: re } = await players[chess.turn()].client.rpc('resign', { p_game: gameId });
    if (re) err(`resign: ${re.message.slice(0, 60)}`);
  }
  stats.finished++;
  for (const [client, ch] of channels) await client.removeChannel(ch);
}

async function main() {
  if (args.cleanup) return cleanup();
  const run = Date.now().toString(36);
  console.log(`run ${run}: ${GAMES} games, ${PLIES} plies, ~${THINK} ms per move`);
  const raw = await makeUsers(run, GAMES * 2);
  const users = [];
  for (let i = 0; i < raw.length; i++) users.push(await signIn(raw[i], i, run));
  console.log(`${users.length} players signed in; starting games`);
  const started = performance.now();
  const ticker = setInterval(() => process.stdout.write(`\r  moves ${stats.moves} · games done ${stats.finished}/${GAMES}   `), 1000);
  await Promise.all(Array.from({ length: GAMES }, (_, g) => playGame(users[g * 2], users[g * 2 + 1]).catch((e) => err(String(e.message ?? e).slice(0, 60)))));
  clearInterval(ticker);
  const secs = (performance.now() - started) / 1000;
  console.log('\n');
  console.log(`games ${stats.finished}/${GAMES} in ${secs.toFixed(1)} s, ${stats.moves} moves (${(stats.moves / secs).toFixed(1)} moves/s)`);
  console.log(`play_move round trip  p50 ${pct(stats.rpc, 50)} ms · p95 ${pct(stats.rpc, 95)} ms · max ${pct(stats.rpc, 100)} ms`);
  console.log(`move broadcast        p50 ${pct(stats.broadcast, 50)} ms · p95 ${pct(stats.broadcast, 95)} ms · seen ${stats.broadcast.length}/${stats.moves}`);
  console.log('errors', Object.keys(stats.errors).length ? stats.errors : 'none');
  console.log(`\nAccounts recorded in scripts/.loadtest-${run}.json. Run with --cleanup to remove them.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

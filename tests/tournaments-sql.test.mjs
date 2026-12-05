import { describe, expect, it } from 'vitest';
import { setup, as } from './sql-harness.mjs';

describe('hosted tournaments (SQL)', () => {
  it('runs Swiss, round robin and Arena events end to end', async () => {
const db = await setup();
const failures = [];
const ok = (c, m) => { if (!c) failures.push(m); };
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const rpc = async (uid, fn, args = []) => { await as(db, uid); const ph = args.map((_, i) => `$${i + 1}`).join(','); return (await db.query(`select public.${fn}(${ph}) as r`, args)).rows[0].r; };
const err = async (uid, fn, args) => { try { await rpc(uid, fn, args); return null; } catch (e) { return e.message; } };

const U = []; const names = ['alice', 'bob', 'cara', 'dan', 'eve', 'finn', 'gus'];
for (let i = 0; i < names.length; i++) {
  const id = `00000000-0000-0000-0000-00000000000${i + 1}`;
  await db.query(`insert into auth.users (id) values ($1)`, [id]);
  await db.query(`update public.profiles set username = $2 where id = $1`, [id, names[i]]);
  await db.query(`select public.ensure_rating($1, 'blitz')`, [id]);
  await db.query(`update public.ratings set rating = $2 where user_id = $1`, [id, 1500 - i * 50]);
  U.push(id);
}
const [A, B, C, D, E, F, G] = U;
// End every active game of a tournament: higher seed (white) wins, except draws every 3rd.
let k = 0;
async function playRound(tid) {
  await as(db, '');
  const gs = (await db.query(`select id from public.games where tournament_id = $1 and status = 'active'`, [tid])).rows;
  for (const g of gs) await db.query(`select public.finish_game($1, $2, 'resign')`, [g.id, (k++ % 3 === 2) ? null : 'w']);
  return gs.length;
}

// ---- validation
ok((await err(A, 'create_tournament', [{ name: 'x', kind: 'swiss', initial_s: 180 }]))?.includes('3 to 60'), 'short name rejected');
ok((await err(A, 'create_tournament', [{ name: 'Big RR', kind: 'roundrobin', initial_s: 180, max_players: 30 }]))?.includes('3 to 16'), 'round robin capped at 16');
ok((await err(null, 'create_tournament', [{ name: 'Anon', kind: 'swiss', initial_s: 180 }]))?.includes('Sign in'), 'anonymous cannot host');

// ---- Swiss, 5 players, 3 rounds, manual start
const sw = await rpc(A, 'create_tournament', [{ name: 'Friday Swiss', kind: 'swiss', rounds: 3, initial_s: 180, increment_s: 2, visibility: 'private' }]);
for (const u of [B, C, D, E]) await rpc(u, 'join_tournament', [sw]);
ok((await one(`select players_count from public.tournaments where id=$1`, [sw])).players_count === 5, '5 players joined');
ok((await err(B, 'start_tournament', [sw]))?.includes('Only the host'), 'non-host cannot start');
ok((await err(B, 'update_tournament', [sw, { name: 'Hijack' }]))?.includes('Only the host'), 'non-host cannot edit');
await rpc(A, 'update_tournament', [sw, { description: 'Bring snacks' }]);
await rpc(A, 'announce_tournament', [sw, 'Round 1 in a minute']);
await rpc(A, 'start_tournament', [sw]);
let t = await one(`select * from public.tournaments where id=$1`, [sw]);
ok(t.status === 'running' && t.current_round === 1, 'swiss started, round 1');
ok((await one(`select count(*)::int n from public.games where tournament_id=$1`, [sw])).n === 2, 'round 1: 2 games');
ok((await one(`select count(*)::int n from public.tournament_players where tournament_id=$1 and byes=1`, [sw])).n === 1, 'round 1: one bye');
ok((await err(F, 'join_tournament', [sw]))?.includes('already started'), 'cannot join a started swiss');
for (let r = 1; r <= 3; r++) {
  const n = await playRound(sw);
  t = await one(`select * from public.tournaments where id=$1`, [sw]);
  void (`     round ${r}: ${n} games ended -> round ${t.current_round}, ${t.status}`);
}
ok(t.status === 'finished', 'swiss finished after 3 rounds without the cron tick');
ok((await one(`select max(byes)::int m from public.tournament_players where tournament_id=$1`, [sw])).m === 1, 'nobody got two byes');
const rem = await one(`select count(*)::int n from (select least(white_id,black_id), greatest(white_id,black_id) from public.games where tournament_id=$1 group by 1,2 having count(*)>1) x`, [sw]);
ok(rem.n === 0, 'no rematches');
await as(db, C);
const det = (await db.query(`select public.get_tournament($1) d`, [sw])).rows[0].d;
void ('     standings:', det.standings.map((s) => `${s.rank}.${s.username} ${s.score} (bh ${s.tiebreak}) ${s.results.map((r) => r.res).join('')}`).join(' | '));
ok(det.standings[0].tiebreak !== null && det.standings.length === 5, 'standings with Buchholz');
const fin = (await db.query(`select payload->>'text' t from public.test_sent where payload->>'text' like 'Friday Swiss is over%'`)).rows;
ok(fin.length === 5, 'every player told their final place: ' + fin[0]?.t);

// ---- privacy: private tournament hidden from other users' list, visible to host
await as(db, F); let list = (await db.query(`select public.list_tournaments() l`)).rows[0].l;
ok(!list.tournaments.some((x) => x.id === sw), 'private tournament hidden from outsiders');
await as(db, A); list = (await db.query(`select public.list_tournaments() l`)).rows[0].l;
ok(list.tournaments.some((x) => x.id === sw && x.hosting), 'host sees their private tournament');
await db.exec(`grant usage on schema public to authenticated; grant select on all tables in schema public to authenticated; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`); await db.query(`set role authenticated`); await as(db, F);
ok((await db.query(`select count(*)::int n from public.tournaments where id=$1`, [sw])).rows[0].n === 0, 'RLS hides private rows from outsiders');
await as(db, B);
ok((await db.query(`select count(*)::int n from public.tournaments where id=$1`, [sw])).rows[0].n === 1, 'RLS shows private rows to players');
await db.query(`reset role`);

// ---- Round robin, 5 players (odd): 5 rounds, everyone meets everyone once, each sits out once
const rr = await rpc(B, 'create_tournament', [{ name: 'Club RR', kind: 'roundrobin', initial_s: 300, max_players: 6 }]);
for (const u of [A, C, D, E]) await rpc(u, 'join_tournament', [rr]);
await rpc(B, 'start_tournament', [rr]);
t = await one(`select * from public.tournaments where id=$1`, [rr]);
ok(t.rounds === 5, 'odd round robin has 5 rounds');
for (let r = 1; r <= 6 && t.status === 'running'; r++) { await playRound(rr); t = await one(`select * from public.tournaments where id=$1`, [rr]); }
ok(t.status === 'finished', 'round robin finished');
const pairs = await one(`select count(*)::int n, count(distinct (least(white_id,black_id)::text || greatest(white_id,black_id)::text))::int d from public.games where tournament_id=$1`, [rr]);
ok(pairs.n === 10 && pairs.d === 10, `all 10 pairings played once (${pairs.n}/${pairs.d})`);
const whites = (await db.query(`select white_id, count(*)::int n from public.games where tournament_id=$1 group by 1`, [rr])).rows.map((r) => r.n);
ok(whites.every((n) => n === 2), 'round robin colours balanced: ' + whites.join(','));

// ---- Round robin 4 players with a withdrawal mid-event -> forfeit wins, no stall
const rr2 = await rpc(C, 'create_tournament', [{ name: 'RR4', kind: 'roundrobin', initial_s: 300, max_players: 4 }]);
for (const u of [D, E, F]) await rpc(u, 'join_tournament', [rr2]);
ok((await err(G, 'join_tournament', [rr2]))?.includes('full'), 'full tournament refuses joins');
await rpc(C, 'start_tournament', [rr2]);
await playRound(rr2);
await rpc(F, 'leave_tournament', [rr2]);
for (let r = 0; r < 4; r++) await playRound(rr2);
t = await one(`select * from public.tournaments where id=$1`, [rr2]);
ok(t.status === 'finished' && t.current_round === 3, 'RR with a withdrawal finished all 3 rounds');

// ---- No-show forfeits in Swiss; resign before move 2 forfeits too
const sw2 = await rpc(D, 'create_tournament', [{ name: 'NoShow Swiss', kind: 'swiss', rounds: 2, initial_s: 60 }]);
await rpc(E, 'join_tournament', [sw2]);
await rpc(D, 'start_tournament', [sw2]);
let g = await one(`select * from public.games where tournament_id=$1 and status='active'`, [sw2]);
await db.query(`update public.games set created_at = now() - interval '2 minutes', turn_started_at = now() - interval '2 minutes' where id=$1`, [g.id]);
await as(db, ''); await db.query(`select public.claim_timeout($1)`, [g.id]);
g = await one(`select * from public.games where id=$1`, [g.id]);
ok(g.end_reason === 'forfeit' && g.winner === 'b' && g.rated === false, 'swiss no-show: White forfeits, unrated');
g = await one(`select * from public.games where tournament_id=$1 and status='active'`, [sw2]);
ok(!!g, 'round 2 paired straight after the forfeit');
const quitter = g.white_id;
await rpc(quitter, 'abort_game', [g.id]);
g = await one(`select * from public.games where id=$1`, [g.id]);
ok(g.end_reason === 'forfeit' && g.winner === 'b', 'abort in a swiss counts as a forfeit');
ok((await one(`select status from public.tournaments where id=$1`, [sw2])).status === 'finished', 'swiss with forfeits finished');

// ---- Arena: pairing, no-show pause, host ends early
const ar = await rpc(E, 'create_tournament', [{ name: 'Quick Arena', kind: 'arena', initial_s: 180, duration_min: 20, min_rating: 1300, starts_at: new Date(Date.now() + 600000).toISOString() }]);
ok((await err(G, 'join_tournament', [ar]))?.includes('1300 and up'), 'rating floor enforced: ' + (await err(G, 'join_tournament', [ar])));
await rpc(A, 'join_tournament', [ar]);
await rpc(E, 'start_tournament', [ar]);
t = await one(`select * from public.tournaments where id=$1`, [ar]);
ok(t.status === 'running' && new Date(t.ends_at) > new Date(Date.now() + 19 * 60000), 'arena started early, runs 20 min from now');
await rpc(A, 'arena_pair', [ar]);
const gid = await rpc(E, 'arena_pair', [ar]);
ok(!!gid, 'arena paired two waiting players');
g = await one(`select * from public.games where id=$1`, [gid]);
await db.query(`update public.games set created_at = now() - interval '2 minutes', turn_started_at = now() - interval '2 minutes' where id=$1`, [gid]);
await as(db, ''); await db.query(`select public.claim_timeout($1)`, [gid]);
const absent = await one(`select withdrawn from public.tournament_players where tournament_id=$1 and user_id=$2`, [ar, g.white_id]);
ok(absent.withdrawn === true, 'arena no-show paused');
await rpc(E, 'remove_tournament_player', [ar, A]);
ok((await err(A, 'join_tournament', [ar]))?.includes('removed'), 'removed player cannot rejoin');
await rpc(E, 'end_tournament', [ar]);
ok((await one(`select status from public.tournaments where id=$1`, [ar])).status === 'finished', 'host ended the arena');

// ---- scheduled start + reminder + cancel for lack of players via tick
const sch = await rpc(F, 'create_tournament', [{ name: 'Lonely Swiss', kind: 'swiss', rounds: 3, initial_s: 180, starts_at: new Date(Date.now() + 240000).toISOString() }]);
await as(db, ''); await db.query(`select public.tick_tournaments()`);
ok((await db.query(`select 1 from public.test_sent where payload->>'text' = 'Lonely Swiss starts in 5 minutes.'`)).rows.length === 1, '5-minute reminder sent');
await db.query(`update public.tournaments set starts_at = now() - interval '1 second' where id=$1`, [sch]);
await db.query(`select public.tick_tournaments()`);
ok((await one(`select status from public.tournaments where id=$1`, [sch])).status === 'cancelled', 'swiss with one player called off at start time');

// ---- system schedule still works
await db.query(`select public.schedule_tournaments()`);
ok((await one(`select count(*)::int n from public.tournaments where created_by is null and kind='arena'`)).n >= 4, 'hourly system arenas still scheduled');
await as(db, G); list = (await db.query(`select public.list_tournaments() l`)).rows[0].l;
ok(list.tournaments.length >= 4, `list for a newcomer: ${list.tournaments.length} tournaments`);

// ---- host limit
for (let i = 0; i < 5; i++) await rpc(G, 'create_tournament', [{ name: `G event ${i}`, kind: 'arena', initial_s: 60 }]);
ok((await err(G, 'create_tournament', [{ name: 'One too many', kind: 'arena', initial_s: 60 }]))?.includes('5 open'), 'host limit of 5 open tournaments');
// Round numbers: every round of the 5-player RR has exactly 2 games, numbered 1..5.
const perRound = (await db.query(`select tournament_round r, count(*)::int n from public.games where tournament_id=$1 group by 1 order by 1`, [rr])).rows;
ok(perRound.length === 5 && perRound.every((x, i) => x.r === i + 1 && x.n === 2), 'RR rounds numbered 1..5 with 2 games each: ' + perRound.map((x) => `${x.r}:${x.n}`).join(' '));
    expect(failures).toEqual([]);
  }, 120_000);
});

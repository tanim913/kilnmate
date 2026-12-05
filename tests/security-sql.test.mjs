import { describe, expect, it } from 'vitest';
import { setup, as } from './sql-harness.mjs';

const UID = '00000000-0000-0000-0000-0000000000a1';

describe('API rate limiter and data caps (SQL)', () => {
  it('limits writes per user and per address, never reads or the server key', async () => {
    const db = await setup();
    const failures = [];
    const ok = (c, m) => { if (!c) failures.push(m); };
    const req = async ({ method = 'POST', path, uid = null, ip = null, role = null }) => {
      const claims = uid ? { sub: uid, role: 'authenticated' } : role ? { role } : { role: 'anon' };
      await db.query(`select set_config('request.method', $1, false), set_config('request.path', $2, false),
        set_config('request.jwt.claims', $3, false), set_config('request.headers', $4, false)`,
      [method, path, JSON.stringify(claims), JSON.stringify(ip ? { 'x-forwarded-for': `${ip}, 10.0.0.1` } : {})]);
      // A savepoint per call: a refused call rolls back like a real request, and the open
      // transaction keeps now() fixed, so a burst never straddles the turn of a minute.
      await db.query(`savepoint req`);
      try { await db.query(`select private.check_request()`); await db.query(`release savepoint req`); return null; }
      catch (e) { await db.query(`rollback to savepoint req`); return e; }
    };
    await db.query(`begin`);
    const burst = async (n, args) => { let first = -1; for (let i = 0; i < n; i++) { const e = await req(args); if (e && first < 0) first = i; } return first; };

    // Tight limit: 10 tournaments an hour, the 11th is refused with a 429 message.
    const at = await burst(12, { path: '/rpc/create_tournament', uid: UID });
    ok(at === 10, `create_tournament refused at call ${at}, expected 10`);
    const e = await req({ path: '/rpc/create_tournament', uid: UID });
    ok(e && e.code === 'PGRST' && JSON.parse(e.message).code === '429', 'raises a PostgREST 429');
    ok(e && /too many times/.test(JSON.parse(e.message).message), 'plain-language message');
    // Another user is unaffected.
    ok((await req({ path: '/rpc/create_tournament', uid: '00000000-0000-0000-0000-0000000000a2' })) === null, 'limits are per user');
    // Default limit for other actions: 90 a minute.
    ok((await burst(95, { path: '/rpc/get_tournament', uid: UID })) === 90, 'default per-action limit is 90 a minute');
    // Moves get more room for bullet.
    ok((await burst(200, { path: '/rpc/play_move', uid: '00000000-0000-0000-0000-0000000000a3' })) === -1, '200 moves a minute pass');
    // Visitors are limited per address; reads and the service key are never limited.
    ok((await burst(125, { path: '/rpc/list_tournaments', ip: '203.0.113.9' })) === 120, 'anonymous limit is per address');
    ok((await req({ path: '/rpc/list_tournaments', ip: '203.0.113.10' })) === null, 'other addresses unaffected');
    ok((await burst(200, { method: 'GET', path: '/profiles', uid: UID })) === -1, 'GET reads are not counted');
    ok((await burst(200, { path: '/rpc/settle_game', role: 'service_role' })) === -1, 'service role is never limited');
    // A refused call does not count toward the window (it rolls back), and the table holds one row per window.
    const rows = (await db.query(`select count(*)::int n from private.rate_hits where who = $1`, [UID])).rows[0].n;
    ok(rows === 3, `one row per window and action, got ${rows}`);
    // Read-only RPCs (STABLE functions) run in a read-only transaction even over POST: they must pass, uncounted.
    await req({ path: '/rpc/list_tournaments', uid: UID }).then(() => null);
    await db.query(`commit`);
    await db.query(`begin transaction read only`);
    const ro = await db.query(`select private.check_request()`).then(() => null, (x) => x.message);
    await db.query(`rollback`);
    ok(ro === null, `read-only transaction passes (got ${ro})`);
    // Without request settings (cron, SQL editor) nothing happens.
    await db.query(`select set_config('request.method', '', false)`);
    ok((await db.query(`select private.check_request()`).then(() => null, (x) => x)) === null, 'no request context passes');

    // Clients cannot reach the limiter's table or helpers.
    await db.exec(`grant usage on schema public to authenticated; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
    await db.query(`set role authenticated`);
    ok(await db.query(`select * from private.rate_hits`).then(() => false, () => true), 'rate table is private');
    ok(await db.query(`select private.hit('x', 'y', 60, 1)`).then(() => false, () => true), 'hit() is private');
    await db.query(`reset role`);

    // Data caps.
    await db.query(`insert into auth.users (id) values ($1)`, [UID]);
    const tooBig = JSON.stringify({ junk: 'x'.repeat(40000) + Math.random().toString(36).repeat(2000) });
    ok(await db.query(`update public.profiles set settings = $2::jsonb where id = $1`, [UID, tooBig]).then(() => false, () => true), 'oversized settings refused');
    ok(await db.query(`update public.profiles set settings = '{"sound":true}' where id = $1`, [UID]).then(() => true, () => false), 'normal settings accepted');
    ok(await db.query(`insert into public.lesson_progress (user_id, lesson_id) values ($1, $2)`, [UID, 'x'.repeat(200)]).then(() => false, () => true), 'long lesson id refused');
    ok(await db.query(`insert into public.lesson_progress (user_id, lesson_id) values ($1, 'rules-1')`, [UID]).then(() => true, () => false), 'real lesson id accepted');

    // Puzzles: only real ids and modes.
    await as(db, UID);
    ok(await db.query(`select public.submit_puzzle('not a puzzle id', 1500, true)`).then(() => false, () => true), 'fake puzzle id refused');
    ok(await db.query(`select public.submit_puzzle('0009B', 1058, true)`).then(() => true, () => false), 'real puzzle id accepted');
    ok(await db.query(`select public.submit_rush('anything', 50)`).then(() => false, () => true), 'unknown rush mode refused');
    ok(await db.query(`select public.submit_rush('3min', 50)`).then(() => true, () => false), 'real rush mode accepted');

    expect(failures).toEqual([]);
  }, 60_000);

  it('keeps each player to their own data (visitor, User A, User B, admin)', async () => {
    const db = await setup({ supabaseGrants: true });
    const failures = [];
    const ok = (c, m) => { if (!c) failures.push(m); };
    const A = 'a1000000-0000-0000-0000-000000000001', B = 'b2000000-0000-0000-0000-000000000002', C = 'c3000000-0000-0000-0000-000000000003', ADMIN = 'ad000000-0000-0000-0000-000000000009';
    for (const u of [A, B, C, ADMIN]) await db.query(`insert into auth.users (id) values ($1)`, [u]);
    await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN]);
    const game = (await db.query(`select public.create_game($1, $2, 300, 0, null, false) g`, [A, B])).rows[0].g;
    const other = (await db.query(`select public.create_game($1, $2, 300, 0, null, false) g`, [B, C])).rows[0].g;
    await db.query(`insert into public.lesson_progress (user_id, lesson_id) values ($1, 'rules-1')`, [B]);
    await db.query(`insert into public.friendships (user_id, friend_id) values ($1, $2)`, [B, C]);
    await db.exec(`grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`);

    // Runs one statement as a role and user; returns { rows, count } or { error }.
    const run = async (role, uid, sql, params = []) => {
      await db.query(`select set_config('test.uid', $1, false)`, [uid ?? '']);
      await db.query(`set role ${role}`);
      try { const r = await db.query(sql, params); return { rows: r.rows, count: r.affectedRows ?? r.rows.length }; }
      catch (e) { return { error: e.message }; }
      finally { await db.query(`reset role`); }
    };
    const denied = (r) => Boolean(r.error) || r.count === 0;

    // Visitors: public reads work, private reads are empty, every write is refused.
    ok(!(await run('anon', null, `select username from public.profiles`)).error, 'visitor can read public profiles');
    ok((await run('anon', null, `select * from public.lesson_progress`)).rows?.length === 0, 'visitor sees no lesson progress');
    ok((await run('anon', null, `select * from public.friendships`)).rows?.length === 0, 'visitor sees no friendships');
    ok(denied(await run('anon', null, `update public.profiles set bio = 'x' where id = $1`, [A])), 'visitor cannot edit a profile');
    ok(denied(await run('anon', null, `insert into public.lesson_progress (user_id, lesson_id) values ($1, 'a')`, [A])), 'visitor cannot write progress');
    ok(denied(await run('anon', null, `delete from public.games`)), 'visitor cannot delete games');
    for (const f of [`public.play_move($1, 1, 'e2e4', null)`, `public.resign($1)`, `public.create_tournament('{}'::jsonb)`]) {
      ok(Boolean((await run('anon', null, `select ${f}`, f.includes('$1') ? [game] : [])).error), `visitor cannot call ${f.split('(')[0]}`);
    }
    for (const f of ['public.finish_game($1, null, \'resign\')', 'public.settle_game($1, null, \'resign\')', 'public.create_game($2, $2, 60, 0, null, false)']) {
      ok(Boolean((await run('authenticated', A, `select ${f}`, [game, A].slice(0, f.includes('$2') ? 2 : 1))).error), `players cannot call internal ${f.split('(')[0]}`);
    }

    // User A against User B's data.
    ok((await run('authenticated', A, `update public.profiles set bio = 'hello' where id = $1`, [A])).count === 1, 'A edits own bio');
    ok(denied(await run('authenticated', A, `update public.profiles set bio = 'pwned' where id = $1`, [B])), 'A cannot edit B\'s profile');
    ok(denied(await run('authenticated', A, `update public.profiles set role = 'admin' where id = $1`, [A])), 'A cannot make themselves admin');
    ok(denied(await run('authenticated', A, `update public.profiles set username = 'zzz', avatar_url = 'https://evil' where id = $1`, [A])), 'A cannot change username or avatar directly');
    ok(denied(await run('authenticated', A, `update public.profiles set id = $2 where id = $1`, [A, C])), 'A cannot move their row to another id');
    ok((await run('authenticated', A, `select * from public.lesson_progress where user_id = $1`, [B])).rows?.length === 0, 'A cannot read B\'s lesson progress');
    ok(denied(await run('authenticated', A, `insert into public.lesson_progress (user_id, lesson_id) values ($1, 'x')`, [B])), 'A cannot write B\'s progress');
    ok(denied(await run('authenticated', A, `delete from public.lesson_progress where user_id = $1`, [B])), 'A cannot delete B\'s progress');
    ok((await run('authenticated', A, `select * from public.friendships where user_id = $1`, [B])).rows?.length === 0, 'A cannot read B\'s friend list');
    ok((await run('authenticated', A, `select * from public.puzzle_attempts`)).rows?.length === 0, 'A sees only own puzzle attempts');
    for (const sql of [
      `update public.ratings set rating = 3000 where user_id = '${A}'`,
      `insert into public.rating_history (user_id, category, rating) values ('${A}', 'blitz', 3000)`,
      `update public.games set winner = 'w', status = 'ended' where id = '${game}'`,
      `insert into public.tournaments (name, kind, initial_s, increment_s, category) values ('x', 'arena', 60, 0, 'bullet')`,
      `update public.tournament_players set score = 99`,
      `delete from public.challenges`,
      `insert into public.friendships (user_id, friend_id) values ('${B}', '${A}')`,
      `insert into public.seeks (user_id, initial_s, increment_s, rated, rating, category) values ('${A}', 60, 0, true, 1500, 'bullet')`,
    ]) ok(denied(await run('authenticated', A, sql)), `A cannot write directly: ${sql.slice(0, 40)}`);
    ok(denied(await run('authenticated', A, `insert into public.game_analysis (game_id, depth, review) values ($1, 18, '{}')`, [other])), 'A cannot write a review of a game they did not play');
    ok((await run('authenticated', A, `insert into public.game_analysis (game_id, depth, review) values ($1, 18, '{}')`, [game])).count === 1, 'A can cache a review of their own game');
    ok(Boolean((await run('authenticated', A, `select public.resign($1)`, [other])).error), 'A cannot resign B\'s game');
    ok(Boolean((await run('authenticated', A, `select public.play_move($1, 1, 'e2e4', null)`, [other])).error), 'A cannot move in B\'s game');
    ok(Boolean((await run('authenticated', B, `select public.play_move($1, 1, 'e2e4', null)`, [game])).error), 'B cannot move for White');
    ok(denied(await run('authenticated', A, `insert into public.cms_entries (collection, id, data) values ('themes', 'x', '{}')`)), 'players cannot edit the CMS');
    ok(Boolean((await run('authenticated', A, `select * from private.rate_hits`)).error), 'players cannot read the rate table');

    // Admin: CMS edits allowed.
    ok((await run('authenticated', ADMIN, `insert into public.cms_entries (collection, id, data) values ('themes', 'x', '{}')`)).count === 1, 'admin can edit the CMS');

    expect(failures).toEqual([]);
  }, 60_000);
});

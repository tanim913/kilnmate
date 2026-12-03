-- Tournaments (arena + swiss), scheduled jobs, function permissions.

create or replace function public.join_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'sign in first'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found or t.status = 'finished' then raise exception 'tournament is closed'; end if;
  if t.kind = 'swiss' and t.status = 'running' then raise exception 'this swiss has already started'; end if;
  insert into public.tournament_players (tournament_id, user_id, rating)
  values (p_tournament, uid, (public.ensure_rating(uid, t.category)).rating)
  on conflict (tournament_id, user_id) do update set withdrawn = false;
  update public.tournaments set players_count = (select count(*) from public.tournament_players where tournament_id = p_tournament and not withdrawn)
  where id = p_tournament;
end $$;

create or replace function public.leave_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.tournament_players set withdrawn = true, waiting_since = null
  where tournament_id = p_tournament and user_id = auth.uid();
  -- Before the start, leaving removes you entirely.
  delete from public.tournament_players tp using public.tournaments t
  where tp.tournament_id = p_tournament and tp.user_id = auth.uid() and t.id = tp.tournament_id and t.status = 'scheduled';
  update public.tournaments set players_count = (select count(*) from public.tournament_players where tournament_id = p_tournament and not withdrawn)
  where id = p_tournament;
end $$;

create or replace function public.active_tournament_game(p_tournament uuid, p_user uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.games
  where tournament_id = p_tournament and status = 'active' and p_user in (white_id, black_id)
  order by created_at desc limit 1;
$$;

create or replace function public.get_tournament(p_tournament uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tournament', to_jsonb(t),
    'standings', coalesce((select jsonb_agg(s order by s.rank) from (
        select row_number() over (order by tp.withdrawn, tp.score desc, tp.rating desc) as rank,
               tp.user_id, p.username, p.avatar_url, tp.rating, tp.score, tp.games, tp.fire, tp.withdrawn
        from public.tournament_players tp join public.profiles p on p.id = tp.user_id
        where tp.tournament_id = t.id
        limit 200) s), '[]'),
    'joined', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = auth.uid() and not withdrawn),
    'my_game', public.active_tournament_game(t.id, auth.uid())
  ) from public.tournaments t where t.id = p_tournament;
$$;

-- Arena: idle players poll this every few seconds; the first two waiting players are paired.
create or replace function public.arena_pair(p_tournament uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  t public.tournaments;
  me public.tournament_players;
  opp public.tournament_players;
  existing uuid;
  gid uuid;
begin
  select * into t from public.tournaments where id = p_tournament;
  if not found or t.kind <> 'arena' or t.status <> 'running' or t.ends_at < now() + interval '30 seconds' then return null; end if;
  existing := public.active_tournament_game(p_tournament, uid);
  if existing is not null then return existing; end if;
  update public.tournament_players set waiting_since = coalesce(waiting_since, now())
  where tournament_id = p_tournament and user_id = uid and not withdrawn
  returning * into me;
  if not found then return null; end if;

  select * into opp from public.tournament_players tp
  where tp.tournament_id = p_tournament and tp.user_id <> uid and not tp.withdrawn
    and tp.waiting_since is not null and tp.waiting_since > now() - interval '12 seconds'
    and public.active_tournament_game(p_tournament, tp.user_id) is null
  order by (tp.user_id = me.last_opponent), abs(tp.score - me.score), tp.waiting_since
  limit 1
  for update skip locked;
  if not found then return null; end if;

  update public.tournament_players set waiting_since = null where tournament_id = p_tournament and user_id in (uid, opp.user_id);
  if random() < 0.5 then
    gid := public.create_game(uid, opp.user_id, t.initial_s, t.increment_s, null, t.rated, t.id);
  else
    gid := public.create_game(opp.user_id, uid, t.initial_s, t.increment_s, null, t.rated, t.id);
  end if;
  return gid;
end $$;

-- Swiss: pair the next round by score groups (greedy, avoiding immediate rematches), bye = 1 point.
create or replace function public.swiss_pair_round(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  players uuid[];
  used uuid[] := '{}';
  a uuid;
  b uuid;
  i int;
  j int;
  rnd int;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  rnd := t.current_round + 1;
  select array_agg(user_id order by score desc, rating desc) into players
  from public.tournament_players where tournament_id = p_tournament and not withdrawn;
  if players is null or array_length(players, 1) < 2 then
    update public.tournaments set status = 'finished', ends_at = now() where id = p_tournament;
    return;
  end if;
  update public.tournaments set current_round = rnd where id = p_tournament;
  for i in 1..array_length(players, 1) loop
    a := players[i];
    continue when a = any(used);
    b := null;
    for j in i + 1..array_length(players, 1) loop
      continue when players[j] = any(used);
      if b is null then b := players[j]; end if;
      if not exists (select 1 from public.games g where g.tournament_id = p_tournament
                     and ((g.white_id = a and g.black_id = players[j]) or (g.white_id = players[j] and g.black_id = a))) then
        b := players[j];
        exit;
      end if;
    end loop;
    used := used || a;
    if b is null then
      update public.tournament_players set score = score + 1 where tournament_id = p_tournament and user_id = a;
      perform public.notify_user(a, 'notify', jsonb_build_object('text', format('Round %s: you have a bye (+1).', rnd), 'href', '/tournament/' || p_tournament));
    else
      used := used || b;
      if rnd % 2 = 1 then
        perform public.create_game(a, b, t.initial_s, t.increment_s, null, t.rated, t.id, rnd);
      else
        perform public.create_game(b, a, t.initial_s, t.increment_s, null, t.rated, t.id, rnd);
      end if;
    end if;
  end loop;
end $$;

-- Every minute: start, advance and finish tournaments.
create or replace function public.tick_tournaments() returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
begin
  for t in select * from public.tournaments where status = 'scheduled' and starts_at <= now() loop
    if t.kind = 'arena' then
      update public.tournaments set status = 'running' where id = t.id;
    else
      update public.tournaments set status = 'running' where id = t.id;
      perform public.swiss_pair_round(t.id);
    end if;
    perform public.notify_user(tp.user_id, 'notify', jsonb_build_object('text', t.name || ' has started.', 'href', '/tournament/' || t.id))
    from public.tournament_players tp where tp.tournament_id = t.id and not tp.withdrawn;
  end loop;

  update public.tournaments set status = 'finished'
  where kind = 'arena' and status = 'running' and ends_at <= now()
    and not exists (select 1 from public.games g where g.tournament_id = tournaments.id and g.status = 'active');

  for t in select * from public.tournaments where kind = 'swiss' and status = 'running' loop
    if not exists (select 1 from public.games g where g.tournament_id = t.id and g.status = 'active') then
      if t.current_round >= t.rounds then
        update public.tournaments set status = 'finished', ends_at = now() where id = t.id;
      else
        perform public.swiss_pair_round(t.id);
      end if;
    end if;
  end loop;
end $$;

-- Keeps a rolling schedule: hourly blitz arenas and a nightly rapid swiss.
create or replace function public.schedule_tournaments() returns void
language plpgsql security definer set search_path = public as $$
declare
  h timestamptz;
begin
  for i in 0..3 loop
    h := date_trunc('hour', now()) + make_interval(hours => i + 1);
    if not exists (select 1 from public.tournaments where kind = 'arena' and starts_at = h) then
      insert into public.tournaments (name, kind, initial_s, increment_s, category, starts_at, ends_at)
      values (case when extract(hour from h)::int % 2 = 0 then 'Hourly Blitz Arena' else 'Hourly Bullet Arena' end, 'arena',
              case when extract(hour from h)::int % 2 = 0 then 180 else 60 end,
              case when extract(hour from h)::int % 2 = 0 then 2 else 0 end,
              case when extract(hour from h)::int % 2 = 0 then 'blitz' else 'bullet' end,
              h, h + interval '50 minutes');
    end if;
  end loop;
  h := date_trunc('day', now()) + interval '1 day' + interval '19 hours';
  if not exists (select 1 from public.tournaments where kind = 'swiss' and starts_at = h) then
    insert into public.tournaments (name, kind, initial_s, increment_s, category, starts_at, rounds)
    values ('Kiln Nightly Swiss', 'swiss', 600, 5, 'rapid', h, 5);
  end if;
end $$;

-- Every minute: drop stale seeks, flag expired clocks, abort games that never started.
create or replace function public.sweep_games() returns void
language plpgsql security definer set search_path = public as $$
declare
  gid uuid;
begin
  delete from public.seeks where last_seen < now() - interval '30 seconds';
  for gid in
    select id from public.games
    where status = 'active' and (
      (ply < 2 and coalesce(turn_started_at, created_at) < now() - case when days is null then interval '45 seconds' else interval '1 day' end)
      or (ply >= 2 and turn_started_at + make_interval(secs => (case when (ply % 2 = 0) = (coalesce(split_part(start_fen, ' ', 2), 'w') <> 'b') then white_ms else black_ms end) / 1000.0) < now() - interval '5 seconds')
    )
  loop
    perform public.claim_timeout(gid);
  end loop;
end $$;

-- ------------------------------------------------------------------ permissions
-- Internal helpers must not be callable through the API.

revoke execute on function public.create_game(uuid, uuid, int, int, int, boolean, uuid, int, text) from public, anon, authenticated;
revoke execute on function public.finish_game(uuid, char, text) from public, anon, authenticated;
revoke execute on function public.settle_game(uuid, char, text) from public, anon, authenticated;
revoke execute on function public.ensure_rating(uuid, text) from public, anon, authenticated;
revoke execute on function public.notify_user(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.game_send(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.swiss_pair_round(uuid) from public, anon, authenticated;
revoke execute on function public.tick_tournaments() from public, anon, authenticated;
revoke execute on function public.schedule_tournaments() from public, anon, authenticated;
revoke execute on function public.sweep_games() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.settle_game(uuid, char, text) to service_role;

-- Player actions: signed-in only.
revoke execute on function public.play_move(uuid, int, text, text) from public, anon;
revoke execute on function public.resign(uuid) from public, anon;
revoke execute on function public.abort_game(uuid) from public, anon;
revoke execute on function public.offer_draw(uuid) from public, anon;
revoke execute on function public.respond_draw(uuid, boolean) from public, anon;
revoke execute on function public.offer_takeback(uuid) from public, anon;
revoke execute on function public.respond_takeback(uuid, boolean) from public, anon;
revoke execute on function public.offer_rematch(uuid) from public, anon;
revoke execute on function public.seek(int, int, int, boolean) from public, anon;
revoke execute on function public.cancel_seek() from public, anon;
revoke execute on function public.create_challenge(int, int, int, boolean, text) from public, anon;
revoke execute on function public.accept_challenge(text) from public, anon;
revoke execute on function public.cancel_challenge(text) from public, anon;
revoke execute on function public.complete_onboarding(text, int) from public, anon;
revoke execute on function public.heartbeat() from public, anon;
revoke execute on function public.submit_puzzle(text, int, boolean) from public, anon;
revoke execute on function public.submit_rush(text, int) from public, anon;
revoke execute on function public.add_friend(uuid) from public, anon;
revoke execute on function public.remove_friend(uuid) from public, anon;
revoke execute on function public.join_tournament(uuid) from public, anon;
revoke execute on function public.leave_tournament(uuid) from public, anon;
revoke execute on function public.arena_pair(uuid) from public, anon;
revoke execute on function public.my_games(int) from public, anon;

-- ------------------------------------------------------------------ schedule (pg_cron)

create extension if not exists pg_cron;

select cron.schedule('kilnmate-sweep', '* * * * *', 'select public.sweep_games()');
select cron.schedule('kilnmate-tournaments', '* * * * *', 'select public.tick_tournaments()');
select cron.schedule('kilnmate-schedule', '5 * * * *', 'select public.schedule_tournaments()');
select cron.schedule('kilnmate-leaderboard', '*/5 * * * *', 'refresh materialized view concurrently public.leaderboard');
select cron.schedule('kilnmate-prune', '17 3 * * *', $$delete from public.challenges where created_at < now() - interval '14 days' and status <> 'accepted'$$);

select public.schedule_tournaments();

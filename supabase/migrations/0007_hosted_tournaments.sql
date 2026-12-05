-- Player-hosted tournaments: anyone signed in can run an Arena, Swiss or Round robin, free.
-- Hosts get start / edit / announce / remove / end controls; rounds advance the moment the
-- last game ends; no-shows forfeit instead of stalling a round; Swiss pairs with colour
-- balance and no repeat byes; standings carry Buchholz (Swiss) or Sonneborn-Berger (round robin).

-- ------------------------------------------------------------------ schema

alter table public.tournaments drop constraint if exists tournaments_kind_check;
alter table public.tournaments add constraint tournaments_kind_check check (kind in ('arena', 'swiss', 'roundrobin'));
alter table public.tournaments drop constraint if exists tournaments_status_check;
alter table public.tournaments add constraint tournaments_status_check check (status in ('scheduled', 'running', 'finished', 'cancelled'));
-- No start time = the host starts it with a button.
alter table public.tournaments alter column starts_at drop not null;

alter table public.tournaments
  add column if not exists created_by uuid references public.profiles (id) on delete set null,
  add column if not exists description text,
  add column if not exists visibility text not null default 'public',
  add column if not exists max_players int,
  add column if not exists min_rating int,
  add column if not exists max_rating int,
  add column if not exists duration_min int,
  add column if not exists announcement text,
  add column if not exists announced_at timestamptz,
  add column if not exists started_at timestamptz,
  add column if not exists round_started_at timestamptz,
  add column if not exists reminded boolean not null default false;
alter table public.tournaments drop constraint if exists tournaments_visibility_check;
alter table public.tournaments add constraint tournaments_visibility_check check (visibility in ('public', 'private'));
create index if not exists tournaments_host on public.tournaments (created_by) where created_by is not null;
create index if not exists tournaments_open on public.tournaments (status) where status in ('scheduled', 'running');

alter table public.tournament_players
  add column if not exists banned boolean not null default false,
  add column if not exists byes int not null default 0,
  add column if not exists seed int;
create index if not exists tournament_players_user on public.tournament_players (user_id);

-- Invite-only tournaments are not listed; the link (its id) is the invitation.
drop policy if exists "tournaments are public" on public.tournaments;
drop policy if exists "tournaments are listed" on public.tournaments;
create policy "tournaments are listed" on public.tournaments for select using (
  visibility = 'public'
  or created_by = auth.uid()
  or exists (select 1 from public.tournament_players tp where tp.tournament_id = tournaments.id and tp.user_id = auth.uid())
);

-- ------------------------------------------------------------------ helpers

create or replace function public.ordinal(n bigint) returns text
language sql immutable set search_path = public as $$
  select n::text || case when n % 100 between 11 and 13 then 'th'
                         when n % 10 = 1 then 'st' when n % 10 = 2 then 'nd' when n % 10 = 3 then 'rd' else 'th' end;
$$;

create or replace function public.refresh_tournament_count(p_tournament uuid) returns void
language sql security definer set search_path = public as $$
  update public.tournaments set players_count =
    (select count(*) from public.tournament_players where tournament_id = p_tournament and not withdrawn and not banned)
  where id = p_tournament;
$$;

create or replace function public.notify_tournament(p_tournament uuid, p_text text) returns void
language sql security definer set search_path = public as $$
  select public.notify_user(tp.user_id, 'notify', jsonb_build_object('text', p_text, 'href', '/tournament/' || p_tournament))
  from public.tournament_players tp where tp.tournament_id = p_tournament and not tp.banned;
$$;

-- Plain-language validation shared by create and edit.
create or replace function public.check_tournament(t public.tournaments) returns void
language plpgsql stable set search_path = public as $$
begin
  if t.kind not in ('arena', 'swiss', 'roundrobin') then raise exception 'Pick a format: Arena, Swiss or Round robin.'; end if;
  if t.visibility not in ('public', 'private') then raise exception 'Pick who can join: public or invite link.'; end if;
  if t.name is null or char_length(btrim(t.name)) < 3 or char_length(t.name) > 60 then
    raise exception 'Give the tournament a name of 3 to 60 characters.';
  end if;
  if t.description is not null and char_length(t.description) > 600 then raise exception 'Keep the description under 600 characters.'; end if;
  if t.initial_s is null or t.initial_s < 15 or t.initial_s > 7200 or t.increment_s < 0 or t.increment_s > 60 then
    raise exception 'Pick a clock between 15 seconds and 2 hours, with up to 60 seconds added per move.';
  end if;
  if t.kind = 'arena' and (t.duration_min is null or t.duration_min < 10 or t.duration_min > 360) then
    raise exception 'An arena runs for 10 minutes to 6 hours.';
  end if;
  if t.kind = 'swiss' and (t.rounds is null or t.rounds < 2 or t.rounds > 15) then raise exception 'A Swiss has 2 to 15 rounds.'; end if;
  if t.kind = 'roundrobin' and (t.max_players is null or t.max_players < 3 or t.max_players > 16) then
    raise exception 'A round robin takes 3 to 16 players, since everyone plays everyone.';
  end if;
  if t.max_players is not null and (t.max_players < 2 or t.max_players > 1000) then raise exception 'The player limit must be 2 to 1000.'; end if;
  if t.min_rating is not null and (t.min_rating < 100 or t.min_rating > 3500) then raise exception 'The minimum rating must be 100 to 3500.'; end if;
  if t.max_rating is not null and (t.max_rating < 100 or t.max_rating > 3500) then raise exception 'The maximum rating must be 100 to 3500.'; end if;
  if t.min_rating is not null and t.max_rating is not null and t.min_rating >= t.max_rating then
    raise exception 'The minimum rating must be below the maximum.';
  end if;
  if t.starts_at is not null and (t.starts_at < now() - interval '2 minutes' or t.starts_at > now() + interval '60 days') then
    raise exception 'Pick a start time between now and 60 days from now.';
  end if;
end $$;

-- Locks the tournament and checks the caller hosts it (admins may manage any).
create or replace function public.hosted_tournament(p_tournament uuid) returns public.tournaments
language plpgsql security definer set search_path = public as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.created_by is distinct from auth.uid() and not public.is_admin() then raise exception 'Only the host can do that.'; end if;
  return t;
end $$;

-- Final standings with tiebreaks. Swiss: Buchholz (sum of opponents' scores).
-- Round robin: Sonneborn-Berger (opponents' scores weighted by the result against them). Arena: rating.
create or replace function public.tournament_standings(p_tournament uuid)
returns table (rank bigint, user_id uuid, score numeric, tiebreak numeric, rating double precision, games int, fire boolean, withdrawn boolean)
language sql stable security definer set search_path = public as $$
  with t as (select kind from public.tournaments where id = p_tournament),
  g as (
    select white_id, black_id, winner from public.games
    where tournament_id = p_tournament and status = 'ended'
  ),
  pts as (
    select white_id as uid, black_id as opp, (case winner when 'w' then 1 when 'b' then 0 else 0.5 end)::numeric as p from g
    union all
    select black_id, white_id, (case winner when 'b' then 1 when 'w' then 0 else 0.5 end)::numeric from g
  ),
  tb as (
    select x.uid, sum(o.score) as buchholz, sum(o.score * x.p) as sb
    from pts x join public.tournament_players o on o.tournament_id = p_tournament and o.user_id = x.opp
    group by x.uid
  ),
  entries as (
    select tp.user_id, tp.score, tp.rating, tp.games, tp.fire, tp.withdrawn,
           case (select kind from t) when 'swiss' then coalesce(tb.buchholz, 0) when 'roundrobin' then coalesce(tb.sb, 0) end as tiebreak
    from public.tournament_players tp left join tb on tb.uid = tp.user_id
    where tp.tournament_id = p_tournament and not tp.banned
  )
  select row_number() over (order by r.score desc, r.tiebreak desc nulls last, r.rating desc), r.user_id, r.score, r.tiebreak, r.rating, r.games, r.fire, r.withdrawn
  from entries r;
$$;

-- ------------------------------------------------------------------ pairing

-- One tournament game; the player who has had White less often gets White ("alt" varies ties by board).
create or replace function public.tournament_game(t public.tournaments, a uuid, b uuid, rnd int, alt int default 0) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  da int;
  db int;
begin
  select coalesce(sum(case when white_id = a then 1 else -1 end), 0) into da
  from public.games where tournament_id = t.id and a in (white_id, black_id) and status <> 'aborted';
  select coalesce(sum(case when white_id = b then 1 else -1 end), 0) into db
  from public.games where tournament_id = t.id and b in (white_id, black_id) and status <> 'aborted';
  if da < db or (da = db and (rnd + alt) % 2 = 1) then
    return public.create_game(a, b, t.initial_s, t.increment_s, null, t.rated, t.id, rnd);
  end if;
  return public.create_game(b, a, t.initial_s, t.increment_s, null, t.rated, t.id, rnd);
end $$;

-- Swiss: score groups, greedy, avoids rematches; the bye (1 point) goes to the lowest player without one.
create or replace function public.swiss_pair_round(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  players uuid[];
  used uuid[] := '{}';
  a uuid;
  b uuid;
  bye uuid;
  i int;
  j int;
  n int;
  rnd int;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  rnd := t.current_round + 1;
  select array_agg(user_id order by score desc, rating desc) into players
  from public.tournament_players where tournament_id = p_tournament and not withdrawn and not banned;
  n := coalesce(array_length(players, 1), 0);
  if n < 2 then
    perform public.finish_tournament(p_tournament);
    return;
  end if;
  update public.tournaments set current_round = rnd, round_started_at = now() where id = p_tournament;

  if n % 2 = 1 then
    select user_id into bye from public.tournament_players
    where tournament_id = p_tournament and not withdrawn and not banned
    order by byes, score, rating limit 1;
    used := array[bye];
    update public.tournament_players set score = score + 1, byes = byes + 1 where tournament_id = p_tournament and user_id = bye;
    perform public.notify_user(bye, 'notify', jsonb_build_object('text', format('%s, round %s: you have the bye (+1 point).', t.name, rnd), 'href', '/tournament/' || p_tournament));
  end if;

  for i in 1..n loop
    a := players[i];
    continue when a = any(used);
    b := null;
    for j in i + 1..n loop
      continue when players[j] = any(used);
      if b is null then b := players[j]; end if;
      if not exists (select 1 from public.games g where g.tournament_id = p_tournament and g.status <> 'aborted'
                     and ((g.white_id = a and g.black_id = players[j]) or (g.white_id = players[j] and g.black_id = a))) then
        b := players[j];
        exit;
      end if;
    end loop;
    used := used || a;
    if b is not null then
      used := used || b;
      perform public.tournament_game(t, a, b, rnd);
    end if;
  end loop;
end $$;

-- Round robin by the circle method on the starting seeds: everyone meets everyone once.
-- With an odd field one player sits out each round (no points); a withdrawn opponent is a forfeit win.
create or replace function public.rr_pair_round(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  ids uuid[];
  arr uuid[];
  n int;
  rnd int;
  k int;
  x uuid;
  y uuid;
  xw boolean;
  yw boolean;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  rnd := t.current_round + 1;
  select array_agg(user_id order by seed) into ids from public.tournament_players
  where tournament_id = p_tournament and seed is not null;
  n := coalesce(array_length(ids, 1), 0);
  if n < 2 or rnd > coalesce(t.rounds, 0) then
    perform public.finish_tournament(p_tournament);
    return;
  end if;
  if n % 2 = 1 then
    ids := array_append(ids, null::uuid);
    n := n + 1;
  end if;
  arr := array[ids[1]];
  for k in 0..n - 2 loop
    arr := array_append(arr, ids[2 + ((k + rnd - 1) % (n - 1))]);
  end loop;
  update public.tournaments set current_round = rnd, round_started_at = now() where id = p_tournament;

  for k in 1..n / 2 loop
    x := arr[k];
    y := arr[n + 1 - k];
    if x is null or y is null then
      x := coalesce(x, y);
      perform public.notify_user(x, 'notify', jsonb_build_object('text', format('%s, round %s: you sit this one out.', t.name, rnd), 'href', '/tournament/' || p_tournament));
      continue;
    end if;
    select withdrawn or banned into xw from public.tournament_players where tournament_id = p_tournament and user_id = x;
    select withdrawn or banned into yw from public.tournament_players where tournament_id = p_tournament and user_id = y;
    if xw and yw then
      continue;
    elsif xw or yw then
      update public.tournament_players set score = score + 1
      where tournament_id = p_tournament and user_id = case when xw then y else x end;
      continue;
    end if;
    perform public.tournament_game(t, x, y, rnd, k);
  end loop;
end $$;

create or replace function public.finish_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  s record;
  total bigint;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  if not found or t.status in ('finished', 'cancelled') then return; end if;
  update public.tournaments set status = 'finished', ends_at = now() where id = p_tournament;
  select count(*) into total from public.tournament_standings(p_tournament);
  for s in select * from public.tournament_standings(p_tournament) loop
    perform public.notify_user(s.user_id, 'notify', jsonb_build_object(
      'text', format('%s is over: you finished %s of %s with %s points.', t.name, public.ordinal(s.rank), total, trim_scale(s.score)),
      'href', '/tournament/' || p_tournament));
  end loop;
end $$;

-- Starts a scheduled tournament (host button or start time reached).
create or replace function public.begin_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  n int;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  if not found or t.status <> 'scheduled' then return; end if;
  select count(*) into n from public.tournament_players where tournament_id = t.id and not withdrawn and not banned;
  if t.kind <> 'arena' and n < 2 then
    update public.tournaments set status = 'cancelled', ends_at = now() where id = t.id;
    perform public.notify_tournament(t.id, format('%s was called off: fewer than two players joined.', t.name));
    if t.created_by is not null and not exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = t.created_by) then
      perform public.notify_user(t.created_by, 'notify', jsonb_build_object('text', format('%s was called off: fewer than two players joined.', t.name), 'href', '/tournament/' || t.id));
    end if;
    return;
  end if;
  -- Entry ratings are fixed at the start; seeds follow them.
  update public.tournament_players tp set rating = (public.ensure_rating(tp.user_id, t.category)).rating
  where tp.tournament_id = t.id and not tp.banned;
  update public.tournament_players tp set seed = s.rn
  from (select user_id, row_number() over (order by rating desc, joined_at) as rn
        from public.tournament_players where tournament_id = t.id and not withdrawn and not banned) s
  where tp.tournament_id = t.id and tp.user_id = s.user_id;
  update public.tournaments set
    status = 'running',
    started_at = now(),
    starts_at = coalesce(starts_at, now()),
    ends_at = case when kind = 'arena' then
                case when duration_min is not null then now() + make_interval(mins => duration_min) else ends_at end
              end,
    rounds = case when kind = 'roundrobin' then case when n % 2 = 0 then n - 1 else n end else rounds end
  where id = t.id;
  perform public.notify_tournament(t.id, t.name || ' has started.');
  if t.kind <> 'arena' then
    perform public.advance_tournament(t.id);
  end if;
end $$;

-- Pairs the next round as soon as the current one is over, or finishes the event.
create or replace function public.advance_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  guard int;
begin
  for guard in 1..20 loop
    select * into t from public.tournaments where id = p_tournament for update;
    if not found or t.status <> 'running' then return; end if;
    if exists (select 1 from public.games where tournament_id = p_tournament and status = 'active') then return; end if;
    if t.kind = 'arena' then
      if t.ends_at is not null and t.ends_at <= now() then perform public.finish_tournament(p_tournament); end if;
      return;
    end if;
    if t.current_round >= coalesce(t.rounds, 0) then
      perform public.finish_tournament(p_tournament);
      return;
    end if;
    if t.kind = 'swiss' then perform public.swiss_pair_round(p_tournament);
    else perform public.rr_pair_round(p_tournament); end if;
    -- A round of only byes and forfeits has no games to wait for: pair the next one straight away.
  end loop;
end $$;

-- When a tournament game ends, at commit (after its score is in), move the event on.
create or replace function public.on_tournament_game_end() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tournament_id is not null and old.status = 'active' and new.status <> 'active' then
    perform public.advance_tournament(new.tournament_id);
  end if;
  return null;
end $$;

drop trigger if exists tournament_game_end on public.games;
create constraint trigger tournament_game_end after update of status on public.games
  deferrable initially deferred for each row execute function public.on_tournament_game_end();

-- ------------------------------------------------------------------ no-shows and forfeits

-- Swiss and round robin: a game nobody starts must not hold up the round. The absent side loses, unrated.
create or replace function public.tournament_forfeit(p_game uuid, p_loser char) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.games set rated = false where id = p_game and status = 'active';
  perform public.finish_game(p_game, case p_loser when 'w' then 'b' else 'w' end, 'forfeit');
end $$;

create or replace function public.tournament_kind(p_game uuid) returns text
language sql stable security definer set search_path = public as $$
  select t.kind from public.games g join public.tournaments t on t.id = g.tournament_id where g.id = p_game;
$$;

create or replace function public.claim_timeout(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  g public.games;
  side char;
  left_ms bigint;
  other char;
  kind text;
  absent uuid;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'active' then return; end if;
  side := public.side_to_move(g);
  other := case side when 'w' then 'b' else 'w' end;
  if g.ply < 2 then
    -- First moves have their own window; then the game is aborted (or forfeited in a tournament).
    if now() - coalesce(g.turn_started_at, g.created_at) > (case when g.days is not null then interval '1 day' else interval '45 seconds' end) then
      kind := public.tournament_kind(p_game);
      if kind in ('swiss', 'roundrobin') then
        perform public.tournament_forfeit(p_game, side);
      else
        perform public.finish_game(p_game, null, 'abort');
        if kind = 'arena' then
          -- Pause the absent player so they are not paired again until they come back.
          absent := case side when 'w' then g.white_id else g.black_id end;
          update public.tournament_players set withdrawn = true, waiting_since = null
          where tournament_id = g.tournament_id and user_id = absent;
          perform public.refresh_tournament_count(g.tournament_id);
          perform public.notify_user(absent, 'notify', jsonb_build_object(
            'text', 'You were paused in the arena after missing a game. Rejoin when you are back.',
            'href', '/tournament/' || g.tournament_id));
        end if;
      end if;
    end if;
    return;
  end if;
  left_ms := case side when 'w' then g.white_ms else g.black_ms end
             - (extract(epoch from (now() - g.turn_started_at)) * 1000)::bigint;
  if left_ms <= 0 then
    if public.has_mating_material(g.fen, other) then
      perform public.finish_game(p_game, other, 'timeout');
    else
      perform public.finish_game(p_game, null, 'timeout-insufficient');
    end if;
  end if;
end $$;

create or replace function public.resign(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; me char;
begin
  select * into g from public.games where id = p_game;
  me := public.my_color(g);
  if me is null then raise exception 'not a player in this game'; end if;
  if g.ply < 2 then
    if public.tournament_kind(p_game) in ('swiss', 'roundrobin') then
      perform public.tournament_forfeit(p_game, me);
    else
      perform public.finish_game(p_game, null, 'abort');
    end if;
  else
    perform public.finish_game(p_game, case me when 'w' then 'b' else 'w' end, 'resign');
  end if;
end $$;

create or replace function public.abort_game(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; me char;
begin
  select * into g from public.games where id = p_game;
  me := public.my_color(g);
  if me is null then raise exception 'not a player in this game'; end if;
  if g.ply >= 2 then raise exception 'too late to abort; resign instead'; end if;
  if public.tournament_kind(p_game) in ('swiss', 'roundrobin') then
    perform public.tournament_forfeit(p_game, me);
  else
    perform public.finish_game(p_game, null, 'abort');
  end if;
end $$;

-- ------------------------------------------------------------------ player and host actions

create or replace function public.join_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  uid uuid := auth.uid();
  me public.tournament_players;
  r public.ratings;
  n int;
begin
  if uid is null then raise exception 'Sign in to join.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found or t.status in ('finished', 'cancelled') then raise exception 'This tournament is closed.'; end if;
  if t.kind <> 'arena' and t.status = 'running' then raise exception 'This tournament has already started.'; end if;
  select * into me from public.tournament_players where tournament_id = p_tournament and user_id = uid;
  if found and me.banned then raise exception 'The host removed you from this tournament.'; end if;
  if not found or me.withdrawn then
    select count(*) into n from public.tournament_players where tournament_id = p_tournament and not withdrawn and not banned;
    if t.max_players is not null and n >= t.max_players then raise exception 'This tournament is full (% players).', t.max_players; end if;
  end if;
  r := public.ensure_rating(uid, t.category);
  if uid is distinct from t.created_by then
    if t.min_rating is not null and r.rating < t.min_rating then
      raise exception 'This tournament is for % ratings of % and up; yours is %.', t.category, t.min_rating, round(r.rating);
    end if;
    if t.max_rating is not null and r.rating > t.max_rating then
      raise exception 'This tournament is for % ratings up to %; yours is %.', t.category, t.max_rating, round(r.rating);
    end if;
  end if;
  insert into public.tournament_players (tournament_id, user_id, rating)
  values (p_tournament, uid, r.rating)
  on conflict (tournament_id, user_id) do update set withdrawn = false, waiting_since = null;
  perform public.refresh_tournament_count(p_tournament);
end $$;

create or replace function public.leave_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.tournament_players set withdrawn = true, waiting_since = null
  where tournament_id = p_tournament and user_id = auth.uid();
  -- Before the start, leaving removes you entirely.
  delete from public.tournament_players tp using public.tournaments t
  where tp.tournament_id = p_tournament and tp.user_id = auth.uid() and not tp.banned
    and t.id = tp.tournament_id and t.status = 'scheduled';
  perform public.refresh_tournament_count(p_tournament);
end $$;

create or replace function public.create_tournament(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  t public.tournaments;
begin
  if uid is null then raise exception 'Sign in to host a tournament.'; end if;
  if (select count(*) from public.tournaments where created_by = uid and status in ('scheduled', 'running')) >= 5 then
    raise exception 'You already host 5 open tournaments. Finish or cancel one first.';
  end if;
  t.id := gen_random_uuid();
  t.name := btrim(coalesce(p->>'name', ''));
  t.description := nullif(btrim(coalesce(p->>'description', '')), '');
  t.kind := coalesce(p->>'kind', 'arena');
  t.initial_s := (p->>'initial_s')::int;
  t.increment_s := coalesce((p->>'increment_s')::int, 0);
  t.rated := coalesce((p->>'rated')::boolean, true);
  t.starts_at := nullif(p->>'starts_at', '')::timestamptz;
  t.duration_min := case when t.kind = 'arena' then coalesce((p->>'duration_min')::int, 30) end;
  t.rounds := case when t.kind = 'swiss' then coalesce((p->>'rounds')::int, 5) end;
  t.visibility := coalesce(p->>'visibility', 'public');
  t.max_players := nullif(p->>'max_players', '')::int;
  t.min_rating := nullif(p->>'min_rating', '')::int;
  t.max_rating := nullif(p->>'max_rating', '')::int;
  if t.kind = 'roundrobin' and t.max_players is null then t.max_players := 10; end if;
  perform public.check_tournament(t);
  insert into public.tournaments (id, name, description, kind, initial_s, increment_s, category, rated, starts_at, ends_at,
                                  rounds, duration_min, visibility, max_players, min_rating, max_rating, created_by)
  values (t.id, t.name, t.description, t.kind, t.initial_s, t.increment_s, public.tc_category(t.initial_s, t.increment_s, null),
          t.rated, t.starts_at,
          case when t.kind = 'arena' and t.starts_at is not null then t.starts_at + make_interval(mins => t.duration_min) end,
          t.rounds, t.duration_min, t.visibility, t.max_players, t.min_rating, t.max_rating, uid);
  if coalesce((p->>'host_plays')::boolean, true) then
    perform public.join_tournament(t.id);
  end if;
  return t.id;
end $$;

-- Edit before the start. Keys left out keep their value; "starts_at": "" means the host starts it.
create or replace function public.update_tournament(p_tournament uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments := public.hosted_tournament(p_tournament);
begin
  if t.status <> 'scheduled' then raise exception 'Settings lock once the tournament starts.'; end if;
  if p ? 'name' then t.name := btrim(p->>'name'); end if;
  if p ? 'description' then t.description := nullif(btrim(coalesce(p->>'description', '')), ''); end if;
  if p ? 'kind' then t.kind := p->>'kind'; end if;
  if p ? 'initial_s' then t.initial_s := (p->>'initial_s')::int; end if;
  if p ? 'increment_s' then t.increment_s := (p->>'increment_s')::int; end if;
  if p ? 'rated' then t.rated := (p->>'rated')::boolean; end if;
  if p ? 'starts_at' then t.starts_at := nullif(p->>'starts_at', '')::timestamptz; end if;
  if p ? 'duration_min' then t.duration_min := nullif(p->>'duration_min', '')::int; end if;
  if p ? 'rounds' then t.rounds := nullif(p->>'rounds', '')::int; end if;
  if p ? 'visibility' then t.visibility := p->>'visibility'; end if;
  if p ? 'max_players' then t.max_players := nullif(p->>'max_players', '')::int; end if;
  if p ? 'min_rating' then t.min_rating := nullif(p->>'min_rating', '')::int; end if;
  if p ? 'max_rating' then t.max_rating := nullif(p->>'max_rating', '')::int; end if;
  if t.kind = 'arena' then t.duration_min := coalesce(t.duration_min, 30); t.rounds := null; end if;
  if t.kind = 'swiss' then t.rounds := coalesce(t.rounds, 5); t.duration_min := null; end if;
  if t.kind = 'roundrobin' then t.max_players := coalesce(t.max_players, 10); t.rounds := null; t.duration_min := null; end if;
  perform public.check_tournament(t);
  if t.max_players is not null and t.players_count > t.max_players then
    raise exception '% players have already joined; the limit cannot be lower than that.', t.players_count;
  end if;
  update public.tournaments set
    name = t.name, description = t.description, kind = t.kind, initial_s = t.initial_s, increment_s = t.increment_s,
    category = public.tc_category(t.initial_s, t.increment_s, null), rated = t.rated, starts_at = t.starts_at,
    ends_at = case when t.kind = 'arena' and t.starts_at is not null then t.starts_at + make_interval(mins => t.duration_min) end,
    duration_min = t.duration_min, rounds = t.rounds, visibility = t.visibility, max_players = t.max_players,
    min_rating = t.min_rating, max_rating = t.max_rating, reminded = false
  where id = p_tournament;
end $$;

create or replace function public.start_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments := public.hosted_tournament(p_tournament);
begin
  if t.status <> 'scheduled' then raise exception 'It has already started.'; end if;
  if t.kind <> 'arena' and (select count(*) from public.tournament_players where tournament_id = t.id and not withdrawn and not banned) < 2 then
    raise exception 'Wait for at least two players.';
  end if;
  perform public.begin_tournament(p_tournament);
end $$;

-- Scheduled: cancel. Running: no new pairings; it finishes when the games in progress end.
create or replace function public.end_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments := public.hosted_tournament(p_tournament);
begin
  if t.status = 'scheduled' then
    update public.tournaments set status = 'cancelled', ends_at = now() where id = t.id;
    perform public.notify_tournament(t.id, t.name || ' was cancelled by the host.');
  elsif t.status = 'running' then
    if t.kind = 'arena' then
      update public.tournaments set ends_at = least(coalesce(ends_at, now()), now()) where id = t.id;
    else
      update public.tournaments set rounds = current_round where id = t.id;
    end if;
    perform public.advance_tournament(t.id);
  end if;
end $$;

create or replace function public.remove_tournament_player(p_tournament uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments := public.hosted_tournament(p_tournament);
begin
  if p_user = auth.uid() then raise exception 'Use Leave to withdraw yourself.'; end if;
  update public.tournament_players set banned = true, withdrawn = true, waiting_since = null
  where tournament_id = t.id and user_id = p_user;
  if not found then raise exception 'That player is not in this tournament.'; end if;
  perform public.refresh_tournament_count(t.id);
  perform public.notify_user(p_user, 'notify', jsonb_build_object('text', format('The host removed you from %s.', t.name), 'href', '/tournaments'));
end $$;

create or replace function public.announce_tournament(p_tournament uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments := public.hosted_tournament(p_tournament);
  msg text := nullif(btrim(coalesce(p_text, '')), '');
begin
  if msg is not null and char_length(msg) > 280 then raise exception 'Keep announcements under 280 characters.'; end if;
  update public.tournaments set announcement = msg, announced_at = case when msg is null then null else now() end where id = t.id;
  if msg is not null then perform public.notify_tournament(t.id, format('%s: %s', t.name, msg)); end if;
end $$;

-- ------------------------------------------------------------------ reading

create or replace function public.list_tournaments() returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (
    select tournament_id, withdrawn from public.tournament_players where user_id = auth.uid() and not banned
  ),
  listed as (
    select t.id, t.name, t.kind, t.initial_s, t.increment_s, t.category, t.rated, t.starts_at, t.ends_at, t.rounds,
           t.current_round, t.status, t.players_count, t.max_players, t.min_rating, t.max_rating, t.duration_min,
           t.visibility, t.created_at, p.username as host_name,
           coalesce(t.created_by = auth.uid(), false) as hosting,
           exists (select 1 from mine m where m.tournament_id = t.id and not m.withdrawn) as joined
    from public.tournaments t left join public.profiles p on p.id = t.created_by
    where (t.visibility = 'public' or t.created_by = auth.uid() or t.id in (select tournament_id from mine))
      and (
        t.status in ('scheduled', 'running')
        or (t.status = 'finished' and t.ends_at > now() - interval '12 hours')
        or ((t.created_by = auth.uid() or t.id in (select tournament_id from mine)) and coalesce(t.ends_at, t.created_at) > now() - interval '30 days')
      )
    order by (t.status = 'running') desc, coalesce(t.starts_at, t.created_at)
    limit 200
  )
  select jsonb_build_object('server_now', now(), 'tournaments',
    coalesce(jsonb_agg(to_jsonb(r) order by (r.status = 'running') desc, coalesce(r.starts_at, r.created_at)), '[]'::jsonb))
  from listed r;
$$;

create or replace function public.get_tournament(p_tournament uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tournament', to_jsonb(t) || jsonb_build_object('host_name', (select username from public.profiles where id = t.created_by)),
    'server_now', now(),
    'is_host', coalesce(t.created_by = auth.uid(), false) or public.is_admin(),
    'standings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', s.rank, 'user_id', s.user_id, 'username', p.username, 'avatar_url', p.avatar_url,
        'rating', s.rating, 'score', s.score, 'tiebreak', s.tiebreak, 'games', s.games, 'fire', s.fire, 'withdrawn', s.withdrawn,
        'results', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'g', g.id, 'r', g.tournament_round,
            'c', case when g.white_id = s.user_id then 'w' else 'b' end,
            'o', op.username,
            'res', case when g.status = 'active' then '*'
                        when g.winner is null then 'D'
                        when (g.winner = 'w') = (g.white_id = s.user_id) then 'W' else 'L' end
          ) order by g.created_at), '[]'::jsonb)
          from public.games g
          left join public.profiles op on op.id = case when g.white_id = s.user_id then g.black_id else g.white_id end
          where g.tournament_id = t.id and s.user_id in (g.white_id, g.black_id) and g.status <> 'aborted'
        )
      ) order by s.rank)
      from public.tournament_standings(t.id) s join public.profiles p on p.id = s.user_id
      where s.rank <= 300
    ), '[]'::jsonb),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'round', g.tournament_round, 'status', g.status, 'winner', g.winner, 'end_reason', g.end_reason,
        'white', w.username, 'black', b.username, 'white_id', g.white_id, 'black_id', g.black_id
      ) order by g.created_at desc)
      from (
        select * from public.games g0
        where g0.tournament_id = t.id and g0.status <> 'aborted'
          and (case when t.kind = 'arena' then g0.status = 'active' else g0.tournament_round = t.current_round end)
        order by g0.created_at desc limit 60
      ) g
      join public.profiles w on w.id = g.white_id join public.profiles b on b.id = g.black_id
    ), '[]'::jsonb),
    'joined', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = auth.uid() and not withdrawn and not banned),
    'entered', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = auth.uid() and not banned),
    'banned', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = auth.uid() and banned),
    'my_game', public.active_tournament_game(t.id, auth.uid())
  ) from public.tournaments t where t.id = p_tournament;
$$;

-- ------------------------------------------------------------------ schedule

create or replace function public.tick_tournaments() returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
begin
  -- Five-minute reminder.
  for t in select * from public.tournaments
           where status = 'scheduled' and not reminded and starts_at is not null
             and starts_at <= now() + interval '5 minutes' and starts_at > now() + interval '1 minute' loop
    update public.tournaments set reminded = true where id = t.id;
    perform public.notify_tournament(t.id, t.name || ' starts in 5 minutes.');
  end loop;

  for t in select * from public.tournaments where status = 'scheduled' and starts_at is not null and starts_at <= now() loop
    perform public.begin_tournament(t.id);
  end loop;

  -- A host-started tournament nobody started within a week.
  update public.tournaments set status = 'cancelled', ends_at = now()
  where status = 'scheduled' and starts_at is null and created_at < now() - interval '7 days';

  -- Safety net; rounds normally advance the moment their last game ends.
  for t in select * from public.tournaments where status = 'running' loop
    perform public.advance_tournament(t.id);
  end loop;
end $$;

-- ------------------------------------------------------------------ permissions

revoke execute on function public.ordinal(bigint) from public, anon, authenticated;
revoke execute on function public.refresh_tournament_count(uuid) from public, anon, authenticated;
revoke execute on function public.notify_tournament(uuid, text) from public, anon, authenticated;
revoke execute on function public.check_tournament(public.tournaments) from public, anon, authenticated;
revoke execute on function public.hosted_tournament(uuid) from public, anon, authenticated;
revoke execute on function public.tournament_standings(uuid) from public, anon, authenticated;
revoke execute on function public.tournament_game(public.tournaments, uuid, uuid, int, int) from public, anon, authenticated;
revoke execute on function public.swiss_pair_round(uuid) from public, anon, authenticated;
revoke execute on function public.rr_pair_round(uuid) from public, anon, authenticated;
revoke execute on function public.finish_tournament(uuid) from public, anon, authenticated;
revoke execute on function public.begin_tournament(uuid) from public, anon, authenticated;
revoke execute on function public.advance_tournament(uuid) from public, anon, authenticated;
revoke execute on function public.on_tournament_game_end() from public, anon, authenticated;
revoke execute on function public.tournament_forfeit(uuid, char) from public, anon, authenticated;
revoke execute on function public.tournament_kind(uuid) from public, anon, authenticated;
revoke execute on function public.tick_tournaments() from public, anon, authenticated;

revoke execute on function public.join_tournament(uuid) from public, anon;
revoke execute on function public.leave_tournament(uuid) from public, anon;
revoke execute on function public.create_tournament(jsonb) from public, anon;
revoke execute on function public.update_tournament(uuid, jsonb) from public, anon;
revoke execute on function public.start_tournament(uuid) from public, anon;
revoke execute on function public.end_tournament(uuid) from public, anon;
revoke execute on function public.remove_tournament_player(uuid, uuid) from public, anon;
revoke execute on function public.announce_tournament(uuid, text) from public, anon;
revoke execute on function public.resign(uuid) from public, anon;
revoke execute on function public.abort_game(uuid) from public, anon;
revoke execute on function public.claim_timeout(uuid) from public, anon;
grant execute on function public.join_tournament(uuid), public.leave_tournament(uuid), public.create_tournament(jsonb),
  public.update_tournament(uuid, jsonb), public.start_tournament(uuid), public.end_tournament(uuid),
  public.remove_tournament_player(uuid, uuid), public.announce_tournament(uuid, text),
  public.resign(uuid), public.abort_game(uuid), public.claim_timeout(uuid) to authenticated;
-- list_tournaments and get_tournament stay public: anyone with a link can look before signing in.

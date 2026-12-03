-- Matchmaking, challenges, onboarding, presence, profiles, friends, puzzles, listings.

-- ------------------------------------------------------------------ onboarding and presence

create or replace function public.complete_onboarding(p_username text, p_rating int) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  start double precision := least(2000, greatest(400, coalesce(p_rating, 800)));
  cat text;
begin
  if uid is null then raise exception 'sign in first'; end if;
  if p_username !~ '^[A-Za-z0-9_]{3,20}$' then raise exception 'invalid username'; end if;
  if exists (select 1 from public.profiles where lower(username) = lower(p_username) and id <> uid) then
    raise exception 'That name is taken.';
  end if;
  update public.profiles set username = p_username, onboarded = true where id = uid and not onboarded;
  if not found then raise exception 'already onboarded'; end if;
  foreach cat in array array['bullet', 'blitz', 'rapid', 'daily'] loop
    insert into public.ratings (user_id, category, rating, rd) values (uid, cat, start, 250)
    on conflict (user_id, category) do nothing;
  end loop;
  insert into public.ratings (user_id, category, rating, rd) values (uid, 'puzzle', greatest(800, start), 250)
  on conflict (user_id, category) do nothing;
end $$;

create or replace function public.heartbeat() returns void
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'utc')::date;
begin
  update public.profiles set
    last_seen = now(),
    streak_days = case
      when last_active_day = today then streak_days
      when last_active_day = today - 1 then streak_days + 1
      else 1 end,
    last_active_day = today
  where id = auth.uid();
end $$;

create or replace function public.live_counts() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'online', (select count(*) from public.profiles where last_seen > now() - interval '3 minutes'),
    'playing', (select count(*) * 2 from public.games where status = 'active' and days is null)
  );
$$;

-- ------------------------------------------------------------------ matchmaking
-- Clients call seek() every 3 s while searching: it refreshes their seek and tries to pair.
-- The rating window widens with waiting time; FOR UPDATE SKIP LOCKED keeps concurrent
-- seekers from grabbing the same opponent.

create or replace function public.seek(p_initial int, p_increment int, p_days int, p_rated boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  cat text := public.tc_category(p_initial, p_increment, p_days);
  me_rating double precision;
  mine public.seeks;
  opp public.seeks;
  waited double precision;
  win double precision;
  recent uuid;
  gid uuid;
begin
  if uid is null then raise exception 'sign in first'; end if;
  if not exists (select 1 from public.profiles where id = uid and onboarded) then raise exception 'finish setting up your profile first'; end if;
  if p_days is null and (p_initial < 30 or p_initial > 3600 or p_increment < 0 or p_increment > 60) then raise exception 'unsupported time control'; end if;

  -- Somebody else may have paired us since our last call.
  select g.id into recent from public.games g
  where g.status = 'active' and g.ply = 0 and g.tournament_id is null and g.created_at > now() - interval '20 seconds'
    and uid in (g.white_id, g.black_id)
  order by g.created_at desc limit 1;
  if recent is not null then
    delete from public.seeks where user_id = uid;
    return jsonb_build_object('game_id', recent, 'range', null);
  end if;

  me_rating := (public.ensure_rating(uid, cat)).rating;
  insert into public.seeks (user_id, initial_s, increment_s, days, rated, category, rating)
  values (uid, p_initial, p_increment, p_days, p_rated, cat, me_rating)
  on conflict (user_id) do update set
    last_seen = now(),
    created_at = case when (seeks.initial_s, seeks.increment_s, coalesce(seeks.days, -1), seeks.rated)
                         = (excluded.initial_s, excluded.increment_s, coalesce(excluded.days, -1), excluded.rated)
                      then seeks.created_at else now() end,
    initial_s = excluded.initial_s, increment_s = excluded.increment_s, days = excluded.days,
    rated = excluded.rated, category = excluded.category, rating = excluded.rating
  returning * into mine;

  waited := extract(epoch from (now() - mine.created_at));
  win := case when p_rated then least(700, 100 + 50 * floor(waited / 5)) else 100000 end;

  select * into opp from public.seeks s
  where s.user_id <> uid
    and s.initial_s = p_initial and s.increment_s = p_increment
    and coalesce(s.days, -1) = coalesce(p_days, -1) and s.rated = p_rated
    and s.last_seen > now() - interval '10 seconds'
    and abs(s.rating - me_rating) <= greatest(win, case when s.rated then least(700, 100 + 50 * floor(extract(epoch from (now() - s.created_at)) / 5)) else 100000 end)
  order by abs(s.rating - me_rating), s.created_at
  limit 1
  for update skip locked;

  if not found then
    return jsonb_build_object('game_id', null, 'range', case when p_rated then win else null end);
  end if;

  delete from public.seeks where user_id in (uid, opp.user_id);
  if random() < 0.5 then
    gid := public.create_game(uid, opp.user_id, p_initial, p_increment, p_days, p_rated);
  else
    gid := public.create_game(opp.user_id, uid, p_initial, p_increment, p_days, p_rated);
  end if;
  return jsonb_build_object('game_id', gid, 'range', null);
end $$;

create or replace function public.cancel_seek() returns void
language sql security definer set search_path = public as $$
  delete from public.seeks where user_id = auth.uid();
$$;

-- ------------------------------------------------------------------ challenges (invite links)

create or replace function public.create_challenge(p_initial int, p_increment int, p_days int, p_rated boolean, p_color text) returns text
language plpgsql security definer set search_path = public as $$
declare
  code text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if p_color not in ('w', 'b', 'random') then raise exception 'bad colour'; end if;
  if (select count(*) from public.challenges where creator_id = auth.uid() and status = 'open' and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'too many open challenges';
  end if;
  -- gen_random_uuid() is core (strong random) and needs no extension schema on the search_path.
  code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  insert into public.challenges (code, creator_id, initial_s, increment_s, days, rated, color)
  values (code, auth.uid(), p_initial, p_increment, p_days, p_rated, p_color);
  return code;
end $$;

create or replace function public.get_challenge(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(c) || jsonb_build_object(
    'creator_name', p.username,
    'creator_rating', (select r.rating from public.ratings r where r.user_id = c.creator_id and r.category = public.tc_category(c.initial_s, c.increment_s, c.days)))
  from public.challenges c join public.profiles p on p.id = c.creator_id
  where c.code = p_code and c.status <> 'cancelled' and c.created_at > now() - interval '7 days';
$$;

create or replace function public.accept_challenge(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c public.challenges;
  uid uuid := auth.uid();
  creator_white boolean;
  gid uuid;
begin
  if uid is null then raise exception 'sign in first'; end if;
  select * into c from public.challenges where code = p_code for update;
  if not found or c.status = 'cancelled' then raise exception 'challenge not found'; end if;
  if c.status = 'accepted' then
    if uid in (select white_id from public.games where id = c.game_id union select black_id from public.games where id = c.game_id) then return c.game_id; end if;
    raise exception 'challenge already accepted';
  end if;
  if c.creator_id = uid then raise exception 'you cannot accept your own challenge'; end if;
  creator_white := case c.color when 'w' then true when 'b' then false else random() < 0.5 end;
  gid := case when creator_white
    then public.create_game(c.creator_id, uid, c.initial_s, c.increment_s, c.days, c.rated)
    else public.create_game(uid, c.creator_id, c.initial_s, c.increment_s, c.days, c.rated) end;
  update public.challenges set status = 'accepted', game_id = gid where code = p_code;
  return gid;
end $$;

create or replace function public.cancel_challenge(p_code text) returns void
language sql security definer set search_path = public as $$
  update public.challenges set status = 'cancelled' where code = p_code and creator_id = auth.uid() and status = 'open';
$$;

-- ------------------------------------------------------------------ puzzles

create or replace function public.submit_puzzle(p_puzzle text, p_rating int, p_solved boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r public.ratings;
  n record;
  pr double precision := least(3200, greatest(300, p_rating));
begin
  if uid is null then raise exception 'sign in first'; end if;
  -- One rated attempt per puzzle.
  if exists (select 1 from public.puzzle_attempts where user_id = uid and puzzle_id = p_puzzle) then
    return jsonb_build_object('rating', (public.ensure_rating(uid, 'puzzle')).rating, 'repeat', true);
  end if;
  r := public.ensure_rating(uid, 'puzzle');
  select * into n from public.glicko2(r.rating, r.rd, r.vol, pr, 80, case when p_solved then 1 else 0 end);
  update public.ratings set rating = n.new_r, rd = n.new_rd, vol = n.new_vol, games = games + 1,
    wins = wins + p_solved::int, losses = losses + (not p_solved)::int, best = greatest(best, n.new_r), updated_at = now()
  where user_id = uid and category = 'puzzle';
  insert into public.puzzle_attempts (user_id, puzzle_id, puzzle_rating, solved, rating_after) values (uid, p_puzzle, pr, p_solved, n.new_r);
  insert into public.rating_history (user_id, category, rating) values (uid, 'puzzle', n.new_r);
  return jsonb_build_object('rating', n.new_r);
end $$;

create or replace function public.submit_rush(p_mode text, p_score int) returns void
language sql security definer set search_path = public as $$
  insert into public.rush_scores (user_id, mode, best) values (auth.uid(), left(p_mode, 12), least(greatest(p_score, 0), 200))
  on conflict (user_id, mode) do update set best = greatest(rush_scores.best, excluded.best), updated_at = now();
$$;

-- ------------------------------------------------------------------ friends

create or replace function public.add_friend(p_user uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.friendships (user_id, friend_id) values (auth.uid(), p_user) on conflict do nothing;
$$;

create or replace function public.remove_friend(p_user uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.friendships where user_id = auth.uid() and friend_id = p_user;
$$;

-- ------------------------------------------------------------------ listings

create or replace function public.get_profile(p_username text) returns jsonb
language sql stable security definer set search_path = public as $$
  with p as (select * from public.profiles where lower(username) = lower(p_username))
  select jsonb_build_object(
    'profile', (select jsonb_build_object('id', id, 'username', username, 'display_name', display_name, 'avatar_url', avatar_url,
                 'country', country, 'bio', bio, 'created_at', created_at, 'last_seen', last_seen, 'streak_days', streak_days) from p),
    'ratings', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id') from public.ratings r where r.user_id = (select id from p)), '[]'),
    'history', coalesce((select jsonb_agg(jsonb_build_object('category', h.category, 'rating', h.rating, 'at', h.at) order by h.at)
                 from (select * from public.rating_history where user_id = (select id from p) order by at desc limit 400) h), '[]'),
    'recent', coalesce((select jsonb_agg(x order by x.ended_at desc) from (
                 select g.id, pw.username as white, pb.username as black, g.white_id, g.winner, g.end_reason, g.ended_at, g.category, g.rated
                 from public.games g join public.profiles pw on pw.id = g.white_id join public.profiles pb on pb.id = g.black_id
                 where g.status = 'ended' and (select id from p) in (g.white_id, g.black_id)
                 order by g.ended_at desc limit 20) x), '[]'),
    'is_friend', exists (select 1 from public.friendships f where f.user_id = auth.uid() and f.friend_id = (select id from p)),
    'friends', (select count(*) from public.friendships f where f.user_id = (select id from p)),
    'puzzle_best_rush', (select max(best) from public.rush_scores where user_id = (select id from p))
  ) where exists (select 1 from p);
$$;

create or replace function public.my_games(p_limit int default 100) returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', g.id, 'ended_at', g.ended_at, 'white', pw.username, 'black', pb.username, 'winner', g.winner,
         'end_reason', g.end_reason, 'white_id', g.white_id, 'initial_s', g.initial_s, 'increment_s', g.increment_s,
         'ply', g.ply, 'moves', g.moves, 'start_fen', g.start_fen)
  from public.games g join public.profiles pw on pw.id = g.white_id join public.profiles pb on pb.id = g.black_id
  where g.status = 'ended' and auth.uid() in (g.white_id, g.black_id)
  order by g.ended_at desc limit least(p_limit, 200);
$$;

create or replace function public.live_games(p_limit int default 24) returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', g.id, 'white', pw.username, 'black', pb.username, 'white_rating', g.white_rating,
         'black_rating', g.black_rating, 'category', g.category, 'initial_s', g.initial_s, 'increment_s', g.increment_s,
         'ply', g.ply, 'fen', g.fen)
  from public.games g join public.profiles pw on pw.id = g.white_id join public.profiles pb on pb.id = g.black_id
  where g.status = 'active' and g.days is null and g.ply >= 2
  order by coalesce(g.white_rating, 0) + coalesce(g.black_rating, 0) desc
  limit least(p_limit, 60);
$$;

-- ------------------------------------------------------------------ leaderboard (refreshed by cron)

create materialized view public.leaderboard as
  select row_number() over (partition by r.category order by r.rating desc) as rank,
         r.category, r.user_id, p.username, p.avatar_url, r.rating, r.games
  from public.ratings r join public.profiles p on p.id = r.user_id
  where r.rd < 110 and r.games >= 5;
create unique index leaderboard_pk on public.leaderboard (category, user_id);
create index leaderboard_rank on public.leaderboard (category, rank);
grant select on public.leaderboard to anon, authenticated;

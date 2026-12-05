-- Security hardening.
--   1. A rate limiter that runs before every API write (PostgREST pre-request hook): per signed-in
--      user, or per IP address for visitors, with tighter limits on actions that could be spammed.
--   2. Size caps on the few things players write directly, so nobody can fill the database.
--   3. Table privileges trimmed to what the app uses; RLS already blocks the rest, this is a second wall.
--   4. Puzzle and Puzzle Rush submissions only accept real puzzle ids and real modes.
--
-- To switch the limiter off in an emergency (the API keeps working without it):
--   alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';

-- ------------------------------------------------------------------ 1. rate limiter

create schema if not exists private;
revoke all on schema private from public;

create table if not exists private.rate_hits (
  who text not null,
  action text not null,
  bucket timestamptz not null,
  hits int not null default 1,
  primary key (who, action, bucket)
);
alter table private.rate_hits enable row level security;
revoke all on private.rate_hits from public, anon, authenticated;

-- Counts one hit in the current fixed window; true while the count is within the limit.
create or replace function private.hit(p_who text, p_action text, p_window int, p_max int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  b timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window) * p_window);
  n int;
begin
  insert into private.rate_hits (who, action, bucket) values (p_who, p_action || '@' || p_window, b)
  on conflict (who, action, bucket) do update set hits = private.rate_hits.hits + 1
  returning hits into n;
  return n <= p_max;
end $$;

-- PostgREST calls this before every request. Reads (GET/HEAD) pass straight through; every write
-- and every RPC (supabase-js sends those as POST) is counted.
create or replace function private.check_request() returns void
language plpgsql security definer set search_path = '' as $$
declare
  method text := current_setting('request.method', true);
  path text := coalesce(current_setting('request.path', true), '');
  claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  headers jsonb;
  uid text := claims ->> 'sub';
  who text;
  v_act text;
  matched boolean := false;
  r record;
begin
  if method is null or method in ('GET', 'HEAD', 'OPTIONS') then return; end if;
  -- Read-only RPCs (STABLE functions) run in read-only transactions: nothing to write, nothing to count.
  if current_setting('transaction_read_only', true) = 'on' then return; end if;
  -- The server's own key (edge functions, cron) is never limited.
  if claims ->> 'role' = 'service_role' then return; end if;

  if uid = '' then uid := null; end if;
  if uid is not null then
    who := uid;
  else
    headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
    who := 'ip:' || coalesce(
      nullif(headers ->> 'cf-connecting-ip', ''),
      nullif(trim(split_part(headers ->> 'x-forwarded-for', ',', 1)), ''),
      'unknown');
  end if;
  v_act := lower(regexp_replace(path, '^/+', ''));

  -- Everything one account (or one address) may send per minute, across all actions.
  if not private.hit(who, '*', 60, case when uid is null then 900 else 600 end) then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', '429', 'message', 'Too many requests. Wait a minute and try again.', 'details', null, 'hint', null)::text,
      detail = json_build_object('status', 429, 'headers', json_build_object('Retry-After', '60'))::text;
  end if;

  -- Per action. Polls in the app run every 3 to 15 seconds, so the default leaves room for several tabs.
  for r in
    select l.win, l.lim from (values
      ('rpc/play_move',                  60,  240),
      ('rpc/create_challenge',         3600,   30),
      ('rpc/create_tournament',        3600,   10),
      ('rpc/update_tournament',        3600,   60),
      ('rpc/announce_tournament',      3600,   20),
      ('rpc/join_tournament',          3600,   60),
      ('rpc/leave_tournament',         3600,   60),
      ('rpc/remove_tournament_player', 3600,  120),
      ('rpc/add_friend',               3600,   60),
      ('rpc/remove_friend',            3600,   60),
      ('rpc/offer_draw',                 60,   10),
      ('rpc/offer_takeback',             60,   10),
      ('rpc/offer_rematch',              60,   10),
      ('rpc/submit_puzzle',              60,   30),
      ('rpc/submit_puzzle',           86400, 1500),
      ('rpc/submit_rush',              3600,   30),
      ('rpc/complete_onboarding',      3600,   20),
      ('rpc/delete_my_account',        3600,    5)
    ) l(name, win, lim)
    where l.name = v_act
  loop
    matched := true;
    if not private.hit(who, v_act, r.win, r.lim) then
      raise sqlstate 'PGRST' using
        message = json_build_object('code', '429',
          'message', case when r.win >= 3600
            then 'You have done that too many times. Try again later.'
            else 'Slow down: too many requests. Try again in a minute.' end,
          'details', null, 'hint', null)::text,
        detail = json_build_object('status', 429, 'headers', json_build_object('Retry-After', r.win::text))::text;
    end if;
  end loop;
  if not matched and not private.hit(who, v_act, 60, case when uid is null then 120 else 90 end) then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', '429', 'message', 'Slow down: too many requests. Try again in a minute.', 'details', null, 'hint', null)::text,
      detail = json_build_object('status', 429, 'headers', json_build_object('Retry-After', '60'))::text;
  end if;
end $$;

grant usage on schema private to anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.check_request() to anon, authenticated;

-- Old windows are dropped every 15 minutes.
select cron.schedule('kilnmate-rate-hits', '*/15 * * * *', $$delete from private.rate_hits where bucket < now() - interval '1 day 2 hours'$$);

alter role authenticator set pgrst.db_pre_request = 'private.check_request';
notify pgrst, 'reload config';

-- ------------------------------------------------------------------ 2. size caps on player-written data

alter table public.profiles drop constraint if exists profiles_settings_size;
alter table public.profiles add constraint profiles_settings_size check (pg_column_size(settings) <= 16384) not valid;
alter table public.game_analysis drop constraint if exists game_analysis_review_size;
alter table public.game_analysis add constraint game_analysis_review_size check (pg_column_size(review) <= 524288 and depth between 1 and 40) not valid;
alter table public.lesson_progress drop constraint if exists lesson_progress_id_len;
alter table public.lesson_progress add constraint lesson_progress_id_len check (lesson_id ~ '^[A-Za-z0-9_-]{1,64}$') not valid;

-- ------------------------------------------------------------------ 3. table privileges

-- Not reachable through the API anyway, but nobody outside the server needs them.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
-- Visitors who are not signed in only ever read.
revoke insert, update, delete on all tables in schema public from anon;
-- Signed-in players write these only through the server functions.
revoke insert, update, delete on public.ratings, public.rating_history, public.games, public.seeks,
  public.challenges, public.friendships, public.puzzle_attempts, public.rush_scores,
  public.tournaments, public.tournament_players from authenticated;
-- Kept: profiles (own display name, country, bio and settings), game_analysis (own games' review
-- cache), lesson_progress (own), cms_entries (admins only, by policy).

-- ------------------------------------------------------------------ 4. puzzles

create or replace function public.submit_puzzle(p_puzzle text, p_rating int, p_solved boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r public.ratings;
  n record;
  pr double precision := least(3200, greatest(300, p_rating));
begin
  if uid is null then raise exception 'sign in first'; end if;
  if p_puzzle is null or p_puzzle !~ '^[A-Za-z0-9]{5}$' then raise exception 'unknown puzzle'; end if;
  if p_solved is null then raise exception 'missing result'; end if;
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
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if p_mode is null or p_mode not in ('3min', '5min', 'survival') then raise exception 'unknown rush mode'; end if;
  insert into public.rush_scores (user_id, mode, best) values (auth.uid(), p_mode, least(greatest(coalesce(p_score, 0), 0), 200))
  on conflict (user_id, mode) do update set best = greatest(rush_scores.best, excluded.best), updated_at = now();
end $$;

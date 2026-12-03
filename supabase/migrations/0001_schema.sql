-- Kilnmate schema: profiles, ratings, games, lobby, social, training, tournaments, CMS.
-- All writes that matter for fairness go through SECURITY DEFINER functions (later migrations);
-- clients get read access and a few owner-only writes.

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------ profiles

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  display_name text check (char_length(display_name) <= 60),
  avatar_url text,
  country text check (char_length(country) <= 2),
  bio text check (char_length(bio) <= 280),
  role text not null default 'player' check (role in ('player', 'admin')),
  settings jsonb not null default '{}'::jsonb,
  onboarded boolean not null default false,
  streak_days int not null default 0,
  last_active_day date,
  last_seen timestamptz,
  created_at timestamptz not null default now()
);
create unique index profiles_username_lower on public.profiles (lower(username));
create index profiles_last_seen on public.profiles (last_seen desc);

-- New Google sign-ins get a placeholder profile; onboarding picks the real username.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username, display_name, avatar_url)
  values (
    new.id,
    'player_' || substr(replace(new.id::text, '-', ''), 1, 10),
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), 60),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ------------------------------------------------------------------ ratings (Glicko-2)

create table public.ratings (
  user_id uuid not null references public.profiles (id) on delete cascade,
  category text not null check (category in ('bullet', 'blitz', 'rapid', 'daily', 'puzzle')),
  rating double precision not null default 1200,
  rd double precision not null default 350,
  vol double precision not null default 0.06,
  games int not null default 0,
  wins int not null default 0,
  losses int not null default 0,
  draws int not null default 0,
  best double precision not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);
create index ratings_board on public.ratings (category, rating desc) where rd < 110;

create table public.rating_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  category text not null,
  rating double precision not null,
  game_id uuid,
  at timestamptz not null default now()
);
create index rating_history_user on public.rating_history (user_id, category, at);

-- ------------------------------------------------------------------ games

create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('arena', 'swiss')),
  initial_s int not null,
  increment_s int not null default 0,
  category text not null,
  rated boolean not null default true,
  starts_at timestamptz not null,
  ends_at timestamptz,
  rounds int,
  current_round int not null default 0,
  status text not null default 'scheduled' check (status in ('scheduled', 'running', 'finished')),
  players_count int not null default 0,
  created_at timestamptz not null default now()
);
create index tournaments_time on public.tournaments (starts_at);

create table public.games (
  id uuid primary key default gen_random_uuid(),
  white_id uuid not null references public.profiles (id),
  black_id uuid not null references public.profiles (id),
  status text not null default 'active' check (status in ('active', 'ended', 'aborted')),
  initial_s int not null,
  increment_s int not null default 0,
  days int,
  category text not null,
  rated boolean not null default true,
  start_fen text,
  fen text,
  moves text[] not null default '{}',
  ply int not null default 0,
  white_ms bigint not null,
  black_ms bigint not null,
  turn_started_at timestamptz,
  winner char(1) check (winner in ('w', 'b')),
  end_reason text,
  white_rating double precision,
  black_rating double precision,
  white_delta int,
  black_delta int,
  draw_offer char(1),
  takeback_offer char(1),
  rematch_offer char(1),
  rematch_game uuid,
  tournament_id uuid references public.tournaments (id) on delete set null,
  tournament_round int,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index games_active on public.games (created_at) where status = 'active';
create index games_white on public.games (white_id, ended_at desc);
create index games_black on public.games (black_id, ended_at desc);
create index games_tournament on public.games (tournament_id) where tournament_id is not null;

create table public.game_analysis (
  game_id uuid primary key references public.games (id) on delete cascade,
  depth int not null,
  review jsonb not null,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ lobby

create table public.seeks (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  initial_s int not null,
  increment_s int not null,
  days int,
  rated boolean not null,
  category text not null,
  rating double precision not null,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index seeks_pool on public.seeks (category, initial_s, increment_s, rated, created_at);

create table public.challenges (
  code text primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  initial_s int not null,
  increment_s int not null,
  days int,
  rated boolean not null,
  color text not null check (color in ('w', 'b', 'random')),
  status text not null default 'open' check (status in ('open', 'accepted', 'cancelled')),
  game_id uuid references public.games (id),
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ social and training

create table public.friendships (
  user_id uuid not null references public.profiles (id) on delete cascade,
  friend_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

create table public.puzzle_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  puzzle_id text not null,
  puzzle_rating int not null,
  solved boolean not null,
  rating_after double precision not null,
  at timestamptz not null default now()
);
create index puzzle_attempts_user on public.puzzle_attempts (user_id, at desc);

create table public.rush_scores (
  user_id uuid not null references public.profiles (id) on delete cascade,
  mode text not null,
  best int not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, mode)
);

create table public.lesson_progress (
  user_id uuid not null references public.profiles (id) on delete cascade,
  lesson_id text not null,
  completed_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);

create table public.tournament_players (
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  rating double precision not null,
  score numeric not null default 0,
  games int not null default 0,
  streak int not null default 0,
  fire boolean not null default false,
  withdrawn boolean not null default false,
  waiting_since timestamptz,
  last_opponent uuid,
  joined_at timestamptz not null default now(),
  primary key (tournament_id, user_id)
);
create index tournament_players_score on public.tournament_players (tournament_id, score desc, rating desc);

-- ------------------------------------------------------------------ CMS (public read, admin write)

create table public.cms_entries (
  collection text not null check (collection in ('themes', 'shaderPresets', 'scenarios', 'pieceLore', 'lessons')),
  id text not null,
  data jsonb not null,
  position int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

-- ------------------------------------------------------------------ row level security

alter table public.profiles enable row level security;
alter table public.ratings enable row level security;
alter table public.rating_history enable row level security;
alter table public.games enable row level security;
alter table public.game_analysis enable row level security;
alter table public.seeks enable row level security;
alter table public.challenges enable row level security;
alter table public.friendships enable row level security;
alter table public.puzzle_attempts enable row level security;
alter table public.rush_scores enable row level security;
alter table public.lesson_progress enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_players enable row level security;
alter table public.cms_entries enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create policy "profiles are public" on public.profiles for select using (true);
create policy "own profile update" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
-- Only harmless columns are client-writable; username, role and onboarding go through RPCs.
revoke update on public.profiles from authenticated, anon;
grant update (display_name, country, bio, settings) on public.profiles to authenticated;

create policy "ratings are public" on public.ratings for select using (true);
create policy "rating history is public" on public.rating_history for select using (true);
create policy "games are public" on public.games for select using (true);
create policy "reviews are public" on public.game_analysis for select using (true);
create policy "players cache reviews" on public.game_analysis for insert to authenticated
  with check (exists (select 1 from public.games g where g.id = game_id and auth.uid() in (g.white_id, g.black_id)));
create policy "players refresh reviews" on public.game_analysis for update to authenticated
  using (exists (select 1 from public.games g where g.id = game_id and auth.uid() in (g.white_id, g.black_id)));
create policy "own friendships" on public.friendships for select to authenticated using (user_id = auth.uid() or friend_id = auth.uid());
create policy "own puzzle attempts" on public.puzzle_attempts for select to authenticated using (user_id = auth.uid());
create policy "rush scores are public" on public.rush_scores for select using (true);
create policy "own lesson progress read" on public.lesson_progress for select to authenticated using (user_id = auth.uid());
create policy "own lesson progress write" on public.lesson_progress for insert to authenticated with check (user_id = auth.uid());
create policy "own lesson progress update" on public.lesson_progress for update to authenticated using (user_id = auth.uid());
create policy "tournaments are public" on public.tournaments for select using (true);
create policy "standings are public" on public.tournament_players for select using (true);
create policy "cms is public" on public.cms_entries for select using (true);
create policy "admins edit cms" on public.cms_entries for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- seeks and challenges: no policies, RPC access only.

-- ------------------------------------------------------------------ realtime authorization (private channels)
-- Topics:
--   user:<uid>  own notifications (server-sent only)
--   game:<id>   moves, offers, results (server-sent only) and presence; readable by any signed-in user
--   chat:<id>   player chat; only the two players may read or send
-- Clients can never send broadcasts on game:* topics, so a "move" event always comes from the database.

create or replace function public.is_game_player(p_topic text, p_prefix text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.games g
    where g.id::text = substr(p_topic, char_length(p_prefix) + 1) and auth.uid() in (g.white_id, g.black_id)
  );
$$;

create policy "read own user topic, game topics, own chat" on realtime.messages for select to authenticated
using (
  realtime.topic() = 'user:' || auth.uid()::text
  or realtime.topic() like 'game:%'
  or (realtime.topic() like 'chat:%' and public.is_game_player(realtime.topic(), 'chat:'))
);

create policy "presence in game rooms, broadcast only in own chat" on realtime.messages for insert to authenticated
with check (
  (realtime.messages.extension = 'presence' and realtime.topic() like 'game:%')
  or (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() like 'chat:%'
    and public.is_game_player(realtime.topic(), 'chat:')
  )
);

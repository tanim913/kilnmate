-- Account deletion. A player deletes their account from Settings (delete_my_account), or an
-- admin deletes the auth user from the dashboard; either way the on_auth_user_deleted trigger
-- tidies up. Players with no games disappear entirely. Players with games keep an anonymous
-- profile row ("deleted_…", no name, avatar, country, bio or settings) so their opponents'
-- game histories still read; ratings, puzzle and lesson history, friends and seeks are removed.
-- The Google identity (email, name) lives in auth.users and goes with the user row.

-- Profiles may now outlive their auth user (as the anonymous stub), so drop the cascade.
do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.profiles'::regclass and contype = 'f' and confrelid = 'auth.users'::regclass;
  if c is not null then
    execute format('alter table public.profiles drop constraint %I', c);
  end if;
end $$;

create or replace function public.handle_deleted_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.games where white_id = old.id or black_id = old.id) then
    delete from public.seeks where user_id = old.id;
    delete from public.challenges where creator_id = old.id;
    delete from public.friendships where user_id = old.id or friend_id = old.id;
    delete from public.ratings where user_id = old.id;
    delete from public.rating_history where user_id = old.id;
    delete from public.puzzle_attempts where user_id = old.id;
    delete from public.rush_scores where user_id = old.id;
    delete from public.lesson_progress where user_id = old.id;
    update public.tournament_players set withdrawn = true where user_id = old.id;
    update public.profiles
    set username = 'deleted_' || substr(replace(old.id::text, '-', ''), 1, 12),
        display_name = null, avatar_url = null, country = null, bio = null,
        role = 'player', settings = '{}'::jsonb, streak_days = 0,
        last_active_day = null, last_seen = null
    where id = old.id;
  else
    delete from public.profiles where id = old.id;
  end if;
  return old;
end $$;

drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted after delete on auth.users
for each row execute function public.handle_deleted_user();

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  g record;
begin
  if uid is null then raise exception 'not signed in'; end if;
  -- Live games end first, so opponents get their result (abort before move 2, resign after).
  for g in select id from public.games where status = 'active' and (white_id = uid or black_id = uid) loop
    perform public.resign(g.id);
  end loop;
  delete from auth.users where id = uid;
end $$;

revoke execute on function public.handle_deleted_user() from public, anon, authenticated;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

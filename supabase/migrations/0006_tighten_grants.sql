-- Security Advisor follow-up: close anonymous access the app never uses.
-- Public read RPCs (get_game, get_profile, get_tournament, get_challenge, live_games,
-- live_counts) stay open so spectators and challenge links work before sign-in.

-- Only players claim a flagged opponent's clock.
revoke execute on function public.claim_timeout(uuid) from public, anon;
grant execute on function public.claim_timeout(uuid) to authenticated;

-- Policy helpers: evaluated for signed-in users only (cms writes, realtime topics).
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke execute on function public.is_game_player(text, text) from public, anon;
grant execute on function public.is_game_player(text, text) to authenticated;

-- Used by the pairing functions on the server, never called by clients.
revoke execute on function public.active_tournament_game(uuid, uuid) from public, anon, authenticated;

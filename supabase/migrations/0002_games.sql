-- Glicko-2, game creation, moves with server clocks, endings, offers.
-- Chess legality is checked by both clients on every move; a disputed move or any rule-based
-- ending (mate, stalemate, repetition…) is settled by the verify-game edge function, which
-- replays the stored moves with chess.js and calls settle_game() with the service role.

-- ------------------------------------------------------------------ Glicko-2 (Glickman 2013)

create or replace function public.glicko2(
  r double precision, rd double precision, vol double precision,
  opp_r double precision, opp_rd double precision, score double precision,
  tau double precision default 0.5,
  out new_r double precision, out new_rd double precision, out new_vol double precision
) language plpgsql immutable set search_path = public as $$
declare
  scale constant double precision := 173.7178;
  mu double precision := (r - 1500) / scale;
  phi double precision := rd / scale;
  mu_j double precision := (opp_r - 1500) / scale;
  phi_j double precision := opp_rd / scale;
  g double precision;
  e double precision;
  v double precision;
  delta double precision;
  a double precision;
  big_a double precision;
  big_b double precision;
  f_a double precision;
  f_b double precision;
  c double precision;
  f_c double precision;
  k int;
  eps constant double precision := 0.000001;
  phi_star double precision;
  phi_new double precision;
begin
  g := 1 / sqrt(1 + 3 * phi_j * phi_j / (pi() * pi()));
  e := 1 / (1 + exp(-g * (mu - mu_j)));
  v := 1 / (g * g * e * (1 - e));
  delta := v * g * (score - e);
  a := ln(vol * vol);
  big_a := a;
  if delta * delta > phi * phi + v then
    big_b := ln(delta * delta - phi * phi - v);
  else
    k := 1;
    loop
      big_b := a - k * tau;
      exit when ((exp(big_b) * (delta * delta - phi * phi - v - exp(big_b))) / (2 * power(phi * phi + v + exp(big_b), 2)) - (big_b - a) / (tau * tau)) >= 0;
      k := k + 1;
      exit when k > 100;
    end loop;
  end if;
  f_a := (exp(big_a) * (delta * delta - phi * phi - v - exp(big_a))) / (2 * power(phi * phi + v + exp(big_a), 2)) - (big_a - a) / (tau * tau);
  f_b := (exp(big_b) * (delta * delta - phi * phi - v - exp(big_b))) / (2 * power(phi * phi + v + exp(big_b), 2)) - (big_b - a) / (tau * tau);
  for i in 1..100 loop
    exit when abs(big_b - big_a) <= eps;
    c := big_a + (big_a - big_b) * f_a / (f_b - f_a);
    f_c := (exp(c) * (delta * delta - phi * phi - v - exp(c))) / (2 * power(phi * phi + v + exp(c), 2)) - (c - a) / (tau * tau);
    if f_c * f_b <= 0 then
      big_a := big_b;
      f_a := f_b;
    else
      f_a := f_a / 2;
    end if;
    big_b := c;
    f_b := f_c;
  end loop;
  new_vol := exp(big_a / 2);
  phi_star := sqrt(phi * phi + new_vol * new_vol);
  phi_new := 1 / sqrt(1 / (phi_star * phi_star) + 1 / v);
  new_r := 1500 + scale * (mu + phi_new * phi_new * g * (score - e));
  new_rd := least(350, greatest(45, scale * phi_new));
end $$;

-- ------------------------------------------------------------------ helpers

create or replace function public.tc_category(p_initial int, p_increment int, p_days int) returns text
language sql immutable set search_path = public as $$
  select case
    when p_days is not null then 'daily'
    when p_initial + 40 * p_increment < 180 then 'bullet'
    when p_initial + 40 * p_increment < 600 then 'blitz'
    else 'rapid' end;
$$;

create or replace function public.ensure_rating(p_user uuid, p_category text) returns public.ratings
language plpgsql security definer set search_path = public as $$
declare
  row public.ratings;
begin
  insert into public.ratings (user_id, category) values (p_user, p_category) on conflict do nothing;
  select * into row from public.ratings where user_id = p_user and category = p_category;
  return row;
end $$;

create or replace function public.notify_user(p_user uuid, p_event text, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  select realtime.send(p_payload, p_event, 'user:' || p_user::text, true);
$$;

create or replace function public.game_send(p_game uuid, p_event text, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  select realtime.send(p_payload, p_event, 'game:' || p_game::text, true);
$$;

create or replace function public.side_to_move(g public.games) returns char
language sql immutable set search_path = public as $$
  select case when (g.ply % 2 = 0) = (coalesce(split_part(g.start_fen, ' ', 2), 'w') <> 'b') then 'w' else 'b' end;
$$;

-- Bare king, or king + one minor piece (from the side's pieces in a FEN). Used for timeout draws.
create or replace function public.has_mating_material(p_fen text, p_color char) returns boolean
language plpgsql immutable set search_path = public as $$
declare
  board text := split_part(coalesce(p_fen, ''), ' ', 1);
  pieces text;
begin
  if board = '' then return true; end if;
  if p_color = 'w' then pieces := regexp_replace(board, '[^PNBRQ]', '', 'g');
  else pieces := regexp_replace(board, '[^pnbrq]', '', 'g'); end if;
  return not (char_length(pieces) = 0 or (char_length(pieces) = 1 and pieces ~* '^[nb]$'));
end $$;

create or replace function public.create_game(
  p_white uuid, p_black uuid, p_initial int, p_increment int, p_days int, p_rated boolean,
  p_tournament uuid default null, p_round int default null, p_start_fen text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  cat text := public.tc_category(p_initial, p_increment, p_days);
  rw public.ratings := public.ensure_rating(p_white, cat);
  rb public.ratings := public.ensure_rating(p_black, cat);
  ms bigint := case when p_days is not null then p_days::bigint * 86400000 else p_initial::bigint * 1000 end;
  gid uuid;
begin
  insert into public.games (white_id, black_id, initial_s, increment_s, days, category, rated, start_fen, fen,
                            white_ms, black_ms, white_rating, black_rating, tournament_id, tournament_round)
  values (p_white, p_black, p_initial, p_increment, p_days, cat, p_rated, p_start_fen, p_start_fen,
          ms, ms, rw.rating, rb.rating, p_tournament, p_round)
  returning id into gid;
  perform public.notify_user(p_white, 'game_start', jsonb_build_object('game_id', gid, 'auto', true));
  perform public.notify_user(p_black, 'game_start', jsonb_build_object('game_id', gid, 'auto', true));
  return gid;
end $$;

-- ------------------------------------------------------------------ game end + ratings + tournament scoring

create or replace function public.finish_game(p_game uuid, p_winner char, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  g public.games;
  rw public.ratings;
  rb public.ratings;
  sw double precision;
  nw record;
  nb record;
  dw int;
  db int;
  aborted boolean := p_reason = 'abort';
  tp_win uuid;
  tp_lose uuid;
  t public.tournaments;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'active' then return; end if;

  update public.games set
    status = case when aborted then 'aborted' else 'ended' end,
    winner = p_winner, end_reason = p_reason, ended_at = now(),
    draw_offer = null, takeback_offer = null
  where id = p_game;

  if g.rated and not aborted then
    rw := public.ensure_rating(g.white_id, g.category);
    rb := public.ensure_rating(g.black_id, g.category);
    sw := case p_winner when 'w' then 1 when 'b' then 0 else 0.5 end;
    select * into nw from public.glicko2(rw.rating, rw.rd, rw.vol, rb.rating, rb.rd, sw);
    select * into nb from public.glicko2(rb.rating, rb.rd, rb.vol, rw.rating, rw.rd, 1 - sw);
    dw := round(nw.new_r - rw.rating);
    db := round(nb.new_r - rb.rating);
    update public.ratings set rating = nw.new_r, rd = nw.new_rd, vol = nw.new_vol, games = games + 1,
      wins = wins + (sw = 1)::int, losses = losses + (sw = 0)::int, draws = draws + (sw = 0.5)::int,
      best = greatest(best, nw.new_r), updated_at = now()
    where user_id = g.white_id and category = g.category;
    update public.ratings set rating = nb.new_r, rd = nb.new_rd, vol = nb.new_vol, games = games + 1,
      wins = wins + (sw = 0)::int, losses = losses + (sw = 1)::int, draws = draws + (sw = 0.5)::int,
      best = greatest(best, nb.new_r), updated_at = now()
    where user_id = g.black_id and category = g.category;
    insert into public.rating_history (user_id, category, rating, game_id)
    values (g.white_id, g.category, nw.new_r, g.id), (g.black_id, g.category, nb.new_r, g.id);
    update public.games set white_delta = dw, black_delta = db where id = p_game;
  end if;

  -- Tournament scoring. Arena: win 2 (4 on fire), draw 1, fire after two straight wins. Swiss: 1 / ½.
  if g.tournament_id is not null and not aborted then
    select * into t from public.tournaments where id = g.tournament_id;
    if t.kind = 'arena' then
      if p_winner is null then
        update public.tournament_players set score = score + case when fire then 2 else 1 end, games = games + 1,
          streak = 0, fire = false, last_opponent = case when user_id = g.white_id then g.black_id else g.white_id end
        where tournament_id = t.id and user_id in (g.white_id, g.black_id);
      else
        tp_win := case p_winner when 'w' then g.white_id else g.black_id end;
        tp_lose := case p_winner when 'w' then g.black_id else g.white_id end;
        update public.tournament_players set score = score + case when fire then 4 else 2 end, games = games + 1,
          streak = streak + 1, fire = streak + 1 >= 2, last_opponent = tp_lose
        where tournament_id = t.id and user_id = tp_win;
        update public.tournament_players set games = games + 1, streak = 0, fire = false, last_opponent = tp_win
        where tournament_id = t.id and user_id = tp_lose;
      end if;
    else
      update public.tournament_players set games = games + 1,
        score = score + case when p_winner is null then 0.5
                             when (p_winner = 'w' and user_id = g.white_id) or (p_winner = 'b' and user_id = g.black_id) then 1
                             else 0 end
      where tournament_id = t.id and user_id in (g.white_id, g.black_id);
    end if;
  end if;

  perform public.game_send(p_game, 'end', jsonb_build_object('winner', p_winner, 'reason', p_reason));
end $$;

-- Service-role entry point for the verify-game edge function.
create or replace function public.settle_game(p_game uuid, p_winner char, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_reason not in ('checkmate', 'stalemate', 'threefold', 'fifty-move', 'insufficient', 'illegal') then
    raise exception 'unsupported reason %', p_reason;
  end if;
  perform public.finish_game(p_game, p_winner, p_reason);
end $$;

-- ------------------------------------------------------------------ reading a game

create or replace function public.get_game(p_game uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(g) || jsonb_build_object('server_now', now()) from public.games g where g.id = p_game;
$$;

-- ------------------------------------------------------------------ moves

create or replace function public.play_move(p_game uuid, p_ply int, p_uci text, p_fen text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g public.games;
  me char;
  mover_ms bigint;
  now_ts timestamptz := clock_timestamp();
  elapsed bigint;
  w bigint;
  b bigint;
begin
  if p_uci !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then raise exception 'bad move format'; end if;
  select * into g from public.games where id = p_game for update;
  if not found then raise exception 'game not found'; end if;
  if g.status <> 'active' then raise exception 'game is over'; end if;
  me := case auth.uid() when g.white_id then 'w' when g.black_id then 'b' end;
  if me is null then raise exception 'not a player in this game'; end if;
  if public.side_to_move(g) <> me then raise exception 'not your turn'; end if;
  if p_ply <> g.ply + 1 then raise exception 'out of sync (expected ply %)', g.ply + 1; end if;

  w := g.white_ms;
  b := g.black_ms;
  mover_ms := case me when 'w' then w else b end;
  -- Clocks run once both sides have made a move (chess.com convention).
  if g.ply >= 2 and g.turn_started_at is not null then
    elapsed := (extract(epoch from (now_ts - g.turn_started_at)) * 1000)::bigint;
    mover_ms := mover_ms - elapsed;
    if mover_ms <= 0 then
      if me = 'w' then w := 0; else b := 0; end if;
      update public.games set white_ms = w, black_ms = b where id = p_game;
      perform public.finish_game(p_game,
        case when public.has_mating_material(g.fen, case me when 'w' then 'b' else 'w' end) then (case me when 'w' then 'b' else 'w' end) else null end,
        case when public.has_mating_material(g.fen, case me when 'w' then 'b' else 'w' end) then 'timeout' else 'timeout-insufficient' end);
      -- Not an exception: that would roll the result back.
      return jsonb_build_object('flagged', true);
    end if;
  end if;
  if g.days is not null then
    mover_ms := g.days::bigint * 86400000;
  elsif g.ply >= 2 then
    mover_ms := mover_ms + g.increment_s::bigint * 1000;
  end if;
  if me = 'w' then w := mover_ms; else b := mover_ms; end if;

  update public.games set
    moves = moves || p_uci, ply = p_ply, fen = coalesce(left(p_fen, 100), fen),
    white_ms = w, black_ms = b, turn_started_at = now_ts,
    draw_offer = null, takeback_offer = null
  where id = p_game;

  perform public.game_send(p_game, 'move', jsonb_build_object(
    'ply', p_ply, 'uci', p_uci, 'white_ms', w, 'black_ms', b, 'turn_started_at', now_ts, 'by', me));
  return jsonb_build_object('white_ms', w, 'black_ms', b, 'turn_started_at', now_ts, 'server_now', now_ts);
end $$;

-- Anyone may ask; the server checks its own clock.
create or replace function public.claim_timeout(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  g public.games;
  side char;
  left_ms bigint;
  other char;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'active' then return; end if;
  side := public.side_to_move(g);
  other := case side when 'w' then 'b' else 'w' end;
  if g.ply < 2 then
    -- First moves have their own 30 s (bullet/blitz) to 2 min window; then the game is aborted.
    if now() - coalesce(g.turn_started_at, g.created_at) > (case when g.days is not null then interval '1 day' else interval '45 seconds' end) then
      perform public.finish_game(p_game, null, 'abort');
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

-- ------------------------------------------------------------------ resign, abort, offers

create or replace function public.my_color(g public.games) returns char
language sql stable set search_path = public as $$
  select case auth.uid() when g.white_id then 'w' when g.black_id then 'b' end;
$$;

create or replace function public.resign(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; me char;
begin
  select * into g from public.games where id = p_game;
  me := public.my_color(g);
  if me is null then raise exception 'not a player in this game'; end if;
  if g.ply < 2 then
    perform public.finish_game(p_game, null, 'abort');
  else
    perform public.finish_game(p_game, case me when 'w' then 'b' else 'w' end, 'resign');
  end if;
end $$;

create or replace function public.abort_game(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game;
  if public.my_color(g) is null then raise exception 'not a player in this game'; end if;
  if g.ply >= 2 then raise exception 'too late to abort; resign instead'; end if;
  perform public.finish_game(p_game, null, 'abort');
end $$;

create or replace function public.offer_draw(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; me char;
begin
  select * into g from public.games where id = p_game for update;
  me := public.my_color(g);
  if me is null or g.status <> 'active' then raise exception 'cannot offer a draw now'; end if;
  if g.draw_offer is not null and g.draw_offer <> me then
    perform public.finish_game(p_game, null, 'agreement');
    return;
  end if;
  update public.games set draw_offer = me where id = p_game;
  perform public.game_send(p_game, 'offer', jsonb_build_object('kind', 'draw', 'by', me));
end $$;

create or replace function public.respond_draw(p_game uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; me char;
begin
  select * into g from public.games where id = p_game for update;
  me := public.my_color(g);
  if me is null or g.status <> 'active' or g.draw_offer is null or g.draw_offer = me then return; end if;
  if p_accept then
    perform public.finish_game(p_game, null, 'agreement');
  else
    update public.games set draw_offer = null where id = p_game;
    perform public.game_send(p_game, 'offer', jsonb_build_object('kind', 'draw', 'by', null, 'declined', true));
  end if;
end $$;

-- Takebacks: casual games only. Undoes the requester's last move (and the reply, if any).
create or replace function public.offer_takeback(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; me char;
begin
  select * into g from public.games where id = p_game for update;
  me := public.my_color(g);
  if me is null or g.status <> 'active' or g.rated or g.ply = 0 then raise exception 'takebacks are for casual games'; end if;
  update public.games set takeback_offer = me where id = p_game;
  perform public.game_send(p_game, 'offer', jsonb_build_object('kind', 'takeback', 'by', me));
end $$;

create or replace function public.respond_takeback(p_game uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; me char; n int;
begin
  select * into g from public.games where id = p_game for update;
  me := public.my_color(g);
  if me is null or g.takeback_offer is null or g.takeback_offer = me or g.status <> 'active' then return; end if;
  if p_accept then
    -- Back to the requester's turn: one ply if they just moved, two if the opponent already replied.
    n := case when public.side_to_move(g) = g.takeback_offer then 2 else 1 end;
    n := least(n, g.ply);
    update public.games set moves = moves[1:ply - n], ply = ply - n, fen = null,
      turn_started_at = now(), takeback_offer = null
    where id = p_game;
    perform public.game_send(p_game, 'offer', jsonb_build_object('kind', 'takeback', 'by', null, 'declined', false));
  else
    update public.games set takeback_offer = null where id = p_game;
    perform public.game_send(p_game, 'offer', jsonb_build_object('kind', 'takeback', 'by', null, 'declined', true));
  end if;
end $$;

create or replace function public.offer_rematch(p_game uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare g public.games; me char; nid uuid;
begin
  select * into g from public.games where id = p_game for update;
  me := public.my_color(g);
  if me is null or g.status = 'active' then raise exception 'no rematch available'; end if;
  if g.tournament_id is not null then raise exception 'tournament games have no rematch'; end if;
  if g.rematch_game is not null then return g.rematch_game; end if;
  if g.rematch_offer is not null and g.rematch_offer <> me then
    nid := public.create_game(g.black_id, g.white_id, g.initial_s, g.increment_s, g.days, g.rated);
    update public.games set rematch_game = nid where id = p_game;
    perform public.game_send(p_game, 'offer', jsonb_build_object('kind', 'rematch', 'by', me, 'game_id', nid));
    return nid;
  end if;
  update public.games set rematch_offer = me where id = p_game;
  perform public.game_send(p_game, 'offer', jsonb_build_object('kind', 'rematch', 'by', me));
  return null;
end $$;

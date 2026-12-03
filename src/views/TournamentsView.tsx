import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Flame, Trophy, Clock, Users, ChevronLeft } from 'lucide';
import { Icon } from '../ui/Icon';
import { Avatar } from '../ui/hud';
import { useStage, LEDGER_WIDTH } from './useStage';
import { supabase, onlineAvailable } from '../net/supabase';
import { session, signInWithGoogle, userId } from '../net/auth';
import { ensureUserChannel } from '../net/lobby';
import { href, navigate } from '../app/router';
import { toast } from '../app/store';
import { tcLabel } from '../../shared/timeControl';
import { showIdleBoard } from '../game/GameController';

interface Tournament {
  id: string;
  name: string;
  kind: 'arena' | 'swiss';
  initial_s: number;
  increment_s: number;
  starts_at: string;
  ends_at: string | null;
  rounds: number | null;
  current_round: number;
  status: 'scheduled' | 'running' | 'finished';
  rated: boolean;
  players_count: number;
}

interface Standing {
  rank: number;
  user_id: string;
  username: string;
  avatar_url: string | null;
  rating: number;
  score: number;
  games: number;
  fire: boolean;
  withdrawn: boolean;
}

interface Detail {
  tournament: Tournament;
  standings: Standing[];
  joined: boolean;
  my_game: string | null;
}

function when(t: Tournament): string {
  const s = Date.parse(t.starts_at);
  const now = Date.now();
  if (t.status === 'finished') return 'Finished';
  if (t.status === 'running') {
    if (t.kind === 'swiss') return `Round ${t.current_round} of ${t.rounds}`;
    const left = Math.max(0, Date.parse(t.ends_at ?? t.starts_at) - now);
    return `${Math.ceil(left / 60000)} min left`;
  }
  const m = Math.round((s - now) / 60000);
  return m <= 0 ? 'Starting…' : m < 60 ? `Starts in ${m} min` : new Date(s).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function List(): JSX.Element {
  const [rows, setRows] = useState<Tournament[] | null>(null);
  useEffect(() => {
    if (!supabase) {
      setRows([]);
      return;
    }
    const load = () =>
      void supabase!
        .from('tournaments')
        .select('*')
        .gte('starts_at', new Date(Date.now() - 6 * 3600_000).toISOString())
        .order('starts_at')
        .limit(40)
        .then(({ data }) => setRows((data ?? []) as Tournament[]));
    load();
    const t = window.setInterval(load, 20_000);
    return () => window.clearInterval(t);
  }, []);
  const groups: Array<[string, Tournament[]]> = [
    ['Live now', (rows ?? []).filter((t) => t.status === 'running')],
    ['Upcoming', (rows ?? []).filter((t) => t.status === 'scheduled')],
    ['Recently finished', (rows ?? []).filter((t) => t.status === 'finished').reverse()],
  ];
  return (
    <section class="ledger" aria-label="Tournaments">
      <header class="ledger-head">
        <h1 class="ledger-title">Tournaments</h1>
        <p class="ledger-lede">
          <b>Arena</b>: play as many games as you can before the clock runs out; win two in a row to catch fire and score double. <b>Swiss</b>: fixed rounds, everyone plays at once, paired by score.
        </p>
        <a class="btn btn-quiet" href={href('/leaderboard')}>
          <Icon node={Trophy} size={15} /> Leaderboard
        </a>
      </header>
      {!onlineAvailable ? (
        <div class="empty-state">
          <p>Tournaments appear once online play is connected.</p>
        </div>
      ) : rows === null ? (
        <p class="muted">Loading…</p>
      ) : (
        groups.map(([label, list]) =>
          list.length ? (
            <section key={label} class="ledger-section">
              <h2 class="section-label">{label}</h2>
              <ul class="tourney-list">
                {list.map((t) => (
                  <li key={t.id}>
                    <a class={`tourney-row is-${t.status}`} href={href(`/tournament/${t.id}`)}>
                      <span class="tourney-kind">{t.kind}</span>
                      <span class="tourney-name">{t.name}</span>
                      <span class="mono muted">{tcLabel({ initial: t.initial_s, increment: t.increment_s })}</span>
                      <span class="muted small">
                        <Icon node={Users} size={13} /> {t.players_count}
                      </span>
                      <span class="tourney-when">{when(t)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )
      )}
      {rows && !rows.length && onlineAvailable && <p class="muted">No tournaments scheduled. Hourly arenas are created automatically.</p>}
    </section>
  );
}

function DetailView({ id }: { id: string }): JSX.Element {
  const [d, setD] = useState<Detail | null>(null);
  const [missing, setMissing] = useState(false);
  const pairing = useRef(false);

  const load = async () => {
    if (!supabase) return;
    const { data } = await supabase.rpc('get_tournament', { p_tournament: id });
    if (!data) {
      setMissing(true);
      return;
    }
    setD(data as Detail);
  };

  useEffect(() => {
    ensureUserChannel();
    void load();
    const t = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(t);
  }, [id, session.value?.user.id]);

  // Arena: while joined and idle, ask the server for a pairing.
  useEffect(() => {
    if (!d || !supabase || d.tournament.kind !== 'arena' || d.tournament.status !== 'running' || !d.joined) return;
    const t = window.setInterval(async () => {
      if (pairing.current || d.my_game) return;
      pairing.current = true;
      const { data } = await supabase!.rpc('arena_pair', { p_tournament: id });
      pairing.current = false;
      if (data) navigate(`/game/${data as string}`);
    }, 3000);
    return () => window.clearInterval(t);
  }, [d?.tournament.status, d?.joined, d?.my_game]);

  if (missing) {
    return (
      <section class="ledger">
        <h1 class="ledger-title">Tournament not found</h1>
        <a class="btn" href={href('/tournaments')}>
          All tournaments
        </a>
      </section>
    );
  }
  if (!d) return <section class="ledger"><p class="muted">Loading…</p></section>;

  const t = d.tournament;
  const join = async () => {
    if (!session.value) return void signInWithGoogle();
    const { error } = await supabase!.rpc(d.joined ? 'leave_tournament' : 'join_tournament', { p_tournament: id });
    if (error) toast(error.message, 'error');
    void load();
  };
  const podium = t.status === 'finished' ? d.standings.slice(0, 3) : [];

  return (
    <section class="ledger" aria-label={t.name}>
      <a class="back-link" href={href('/tournaments')}>
        <Icon node={ChevronLeft} size={14} /> Tournaments
      </a>
      <header class="ledger-head">
        <p class="section-label">
          {t.kind} · {t.rated ? 'rated' : 'casual'}
        </p>
        <h1 class="ledger-title">{t.name}</h1>
        <p class="ledger-lede">
          <Icon node={Clock} size={14} /> <span class="mono">{tcLabel({ initial: t.initial_s, increment: t.increment_s })}</span> · {when(t)} · {t.players_count} players
        </p>
        <div class="ledger-actions">
          {t.status !== 'finished' && (
            <button type="button" class={`btn${d.joined ? '' : ' btn-primary'}`} onClick={() => void join()}>
              {d.joined ? (t.status === 'running' ? 'Pause / withdraw' : 'Leave') : session.value ? 'Join' : 'Sign in to join'}
            </button>
          )}
          {d.my_game && (
            <a class="btn btn-primary" href={href(`/game/${d.my_game}`)}>
              Go to your game
            </a>
          )}
          {d.joined && t.status === 'running' && t.kind === 'arena' && !d.my_game && (
            <span class="seek-status">
              <span class="seek-pulse" aria-hidden="true" /> Waiting for a pairing…
            </span>
          )}
        </div>
      </header>
      {podium.length > 0 && (
        <ol class="podium">
          {podium.map((s) => (
            <li key={s.user_id} class={`podium-step rank-${s.rank}`}>
              <Avatar player={{ name: s.username, avatar: s.avatar_url ?? undefined }} size={40} />
              <span>{s.username}</span>
              <span class="mono">{s.score}</span>
            </li>
          ))}
        </ol>
      )}
      <table class="data-table">
        <thead>
          <tr>
            <th class="num">#</th>
            <th>Player</th>
            <th class="num hide-narrow">Rating</th>
            <th class="num hide-narrow">Games</th>
            <th class="num">Score</th>
          </tr>
        </thead>
        <tbody>
          {d.standings.map((s) => (
            <tr key={s.user_id} class={`${s.user_id === userId.value ? 'is-me' : ''}${s.withdrawn ? ' is-withdrawn' : ''}`}>
              <td class="num mono">{s.rank}</td>
              <td>
                <a class="player-link" href={href(`/profile/${s.username}`)}>
                  {s.username}
                </a>
                {s.fire && (
                  <span class="fire" title="On fire: double points">
                    <Icon node={Flame} size={13} />
                  </span>
                )}
              </td>
              <td class="num mono hide-narrow">{Math.round(s.rating)}</td>
              <td class="num mono hide-narrow">{s.games}</td>
              <td class="num mono score">{s.score}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!d.standings.length && <p class="muted">No players yet.</p>}
    </section>
  );
}

export function TournamentsView({ id }: { id?: string }): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, [id]);
  useEffect(() => {
    showIdleBoard('spectate');
  }, []);
  return id ? <DetailView id={id} /> : <List />;
}

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Flame, Trophy, Users, ChevronLeft, Plus, Share2, Play, Pencil, Megaphone, CircleStop, UserMinus, Lock, Crown, Eye, Pause } from 'lucide';
import { Icon } from '../ui/Icon';
import { Avatar } from '../ui/hud';
import { useStage, LEDGER_WIDTH } from './useStage';
import { onlineAvailable } from '../net/supabase';
import { session, signInWithGoogle, userId } from '../net/auth';
import { ensureUserChannel } from '../net/lobby';
import { href, navigate, route } from '../app/router';
import { toast } from '../app/store';
import { showIdleBoard } from '../game/GameController';
import { TournamentForm } from './TournamentForm';
import {
  KIND_INFO,
  KIND_LABEL,
  clockText,
  formatScore,
  tournamentTc,
  tournamentUrl,
  tournamentsApi,
  type Standing,
  type Tournament,
  type TournamentDetail,
  type TournamentGame,
} from '../net/tournaments';

/** Server clock offset, so countdowns agree with the server's start time on every device. */
function useServerNow(serverNow: string | undefined): number {
  const offset = useRef(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (serverNow) offset.current = Date.parse(serverNow) - Date.now();
  }, [serverNow]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now + offset.current;
}

function whenText(t: Tournament, now: number): string {
  if (t.status === 'cancelled') return 'Cancelled';
  if (t.status === 'finished') return 'Finished';
  if (t.status === 'running') {
    if (t.kind !== 'arena') return `Round ${t.current_round} of ${t.rounds}`;
    const left = Math.max(0, Date.parse(t.ends_at ?? '') - now);
    return left > 0 ? `${Math.ceil(left / 60000)} min left` : 'Last games';
  }
  if (!t.starts_at) return 'Host starts it';
  const ms = Date.parse(t.starts_at) - now;
  if (ms <= 0) return 'Starting…';
  if (ms < 3600_000) return `Starts in ${Math.ceil(ms / 60000)} min`;
  return new Date(t.starts_at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function TourneyRow({ t, now }: { t: Tournament; now: number }): JSX.Element {
  return (
    <li>
      <a class={`tourney-row is-${t.status}`} href={href(`/tournament/${t.id}`)}>
        <span class="tourney-kind">{KIND_LABEL[t.kind]}</span>
        <span class="tourney-main">
          <span class="tourney-name">
            {t.name}
            {t.visibility === 'private' && (
              <span class="tourney-lock" title="Invite only">
                <Icon node={Lock} size={12} />
              </span>
            )}
          </span>
          <span class="tourney-sub">
            {t.host_name ? `by ${t.host_name}` : 'Kilnmate'}
            {t.hosting && <span class="tag">Hosting</span>}
            {!t.hosting && t.joined && <span class="tag">Joined</span>}
          </span>
        </span>
        <span class="mono muted">{tournamentTc(t)}</span>
        <span class="muted small tourney-count">
          <Icon node={Users} size={13} /> {t.players_count}
          {t.max_players ? `/${t.max_players}` : ''}
        </span>
        <span class="tourney-when">{whenText(t, now)}</span>
      </a>
    </li>
  );
}

function List(): JSX.Element {
  const [rows, setRows] = useState<Tournament[] | null>(null);
  const [serverNow, setServerNow] = useState<string>();
  const now = useServerNow(serverNow);
  useEffect(() => {
    if (!onlineAvailable) {
      setRows([]);
      return;
    }
    const load = () =>
      void tournamentsApi
        .list()
        .then((r) => {
          setRows(r.tournaments);
          setServerNow(r.server_now);
        })
        .catch(() => setRows((v) => v ?? []));
    load();
    const t = window.setInterval(load, 15_000);
    return () => window.clearInterval(t);
  }, [session.value?.user.id]);

  const all = rows ?? [];
  const mine = all.filter((t) => (t.hosting || t.joined) && (t.status === 'scheduled' || t.status === 'running'));
  const mineIds = new Set(mine.map((t) => t.id));
  const groups: Array<[string, Tournament[]]> = [
    ['Your tournaments', mine],
    ['Live now', all.filter((t) => t.status === 'running' && !mineIds.has(t.id))],
    ['Starting soon', all.filter((t) => t.status === 'scheduled' && !mineIds.has(t.id))],
    ['Finished', all.filter((t) => t.status === 'finished' || (t.status === 'cancelled' && t.hosting)).reverse().slice(0, 12)],
  ];
  const host = () => (session.value ? navigate('/tournaments/new') : void signInWithGoogle());

  return (
    <section class="ledger" aria-label="Tournaments">
      <header class="ledger-head">
        <h1 class="ledger-title">Tournaments</h1>
        <p class="ledger-lede">Join one that is about to start, or host your own for free: Arena, Swiss or Round robin, public or invite-only.</p>
        <div class="ledger-actions">
          <button type="button" class="btn btn-primary" onClick={host} disabled={!onlineAvailable}>
            <Icon node={Plus} size={16} /> Host a tournament
          </button>
          <a class="btn btn-quiet" href={href('/leaderboard')}>
            <Icon node={Trophy} size={15} /> Leaderboard
          </a>
        </div>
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
                  <TourneyRow key={t.id} t={t} now={now} />
                ))}
              </ul>
            </section>
          ) : null,
        )
      )}
      {rows && !rows.length && onlineAvailable && <p class="muted">Nothing scheduled right now. Host one, or check back on the hour for the next arena.</p>}
    </section>
  );
}

// ------------------------------------------------------------------ one tournament

const RESULT_TEXT: Record<'W' | 'L' | 'D' | '*', string> = { W: 'won', L: 'lost', D: 'drew', '*': 'playing' };

function ResultChips({ s, kind }: { s: Standing; kind: Tournament['kind'] }): JSX.Element {
  const list = kind === 'arena' ? s.results.slice(-12) : s.results;
  return (
    <span class="result-chips">
      {list.map((r) => (
        <a
          key={r.g}
          class={`result-chip is-${r.res === '*' ? 'live' : r.res === 'W' ? 'win' : r.res === 'L' ? 'loss' : 'draw'} c-${r.c}`}
          href={href(r.res === '*' ? `/game/${r.g}` : `/review/online/${r.g}`)}
          title={`${r.r ? `Round ${r.r}: ` : ''}${RESULT_TEXT[r.res]} with ${r.c === 'w' ? 'White' : 'Black'} against ${r.o}`}
        >
          {r.res === '*' ? '•' : r.res === 'D' ? '½' : r.res === 'W' ? '1' : '0'}
        </a>
      ))}
    </span>
  );
}

function GameRow({ g }: { g: TournamentGame }): JSX.Element {
  const score = g.status === 'active' ? null : g.winner === 'w' ? '1 – 0' : g.winner === 'b' ? '0 – 1' : '½ – ½';
  const mine = userId.value && (g.white_id === userId.value || g.black_id === userId.value);
  return (
    <li>
      <a class={`pairing-row${mine ? ' is-me' : ''}`} href={href(g.status === 'active' ? `/game/${g.id}` : `/review/online/${g.id}`)}>
        <span class="pairing-side is-w">
          <span class="mini-piece is-white" aria-hidden="true" /> {g.white}
        </span>
        <span class={`pairing-score mono${g.status === 'active' ? ' is-live' : ''}`}>
          {score ?? (
            <>
              <Icon node={Eye} size={13} /> live
            </>
          )}
        </span>
        <span class="pairing-side is-b">
          {g.black} <span class="mini-piece is-black" aria-hidden="true" />
        </span>
      </a>
    </li>
  );
}

function StatusPanel({ d, now }: { d: TournamentDetail; now: number }): JSX.Element | null {
  const t = d.tournament;
  if (t.status === 'scheduled') {
    if (!t.starts_at) {
      return (
        <div class="t-status">
          <span class="t-status-label">Waiting for {d.is_host ? 'you' : 'the host'} to start</span>
          <span class="t-status-big mono">{t.players_count}</span>
          <span class="t-status-sub">{t.players_count === 1 ? 'player in' : 'players in'}</span>
        </div>
      );
    }
    const ms = Date.parse(t.starts_at) - now;
    return (
      <div class="t-status">
        <span class="t-status-label">{ms > 0 ? 'Starts in' : 'Starting'}</span>
        <span class="t-status-big mono" aria-live="off">
          {ms > 0 ? clockText(ms) : '…'}
        </span>
        <span class="t-status-sub">{new Date(t.starts_at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
      </div>
    );
  }
  if (t.status === 'running') {
    if (t.kind === 'arena') {
      const total = Math.max(1, Date.parse(t.ends_at ?? '') - Date.parse(t.started_at ?? t.starts_at ?? ''));
      const left = Math.max(0, Date.parse(t.ends_at ?? '') - now);
      return (
        <div class="t-status is-live">
          <span class="t-status-label">{left > 0 ? 'Ends in' : 'Finishing the last games'}</span>
          <span class="t-status-big mono">{clockText(left)}</span>
          <span class="t-progress" aria-hidden="true">
            <span style={{ width: `${100 - (left / total) * 100}%` }} />
          </span>
        </div>
      );
    }
    const rounds = t.rounds ?? 0;
    return (
      <div class="t-status is-live">
        <span class="t-status-label">Round</span>
        <span class="t-status-big mono">
          {t.current_round}
          <span class="t-status-of">/{rounds}</span>
        </span>
        <span class="t-pips" aria-label={`Round ${t.current_round} of ${rounds}`}>
          {Array.from({ length: rounds }, (_, i) => (
            <span key={i} class={i < t.current_round - 1 ? 'is-done' : i === t.current_round - 1 ? 'is-now' : ''} />
          ))}
        </span>
      </div>
    );
  }
  return null;
}

function HostTools({ d, reload }: { d: TournamentDetail; reload: () => Promise<void> }): JSX.Element {
  const t = d.tournament;
  const [note, setNote] = useState(t.announcement ?? '');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast(ok, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
      setConfirmEnd(false);
    }
  };
  const needTwo = t.kind !== 'arena' && t.players_count < 2;
  return (
    <section class="host-tools" aria-label="Host tools">
      <h2 class="section-label">
        <Icon node={Crown} size={13} /> Host tools
      </h2>
      <div class="ledger-actions">
        {t.status === 'scheduled' && (
          <button type="button" class="btn btn-primary" disabled={busy || needTwo} title={needTwo ? 'Wait for at least two players' : undefined} onClick={() => void act(() => tournamentsApi.start(t.id), `${t.name} has started.`)}>
            <Icon node={Play} size={15} /> Start now
          </button>
        )}
        {t.status === 'scheduled' && (
          <a class="btn" href={href(`/tournament/${t.id}/edit`)}>
            <Icon node={Pencil} size={14} /> Edit settings
          </a>
        )}
        {(t.status === 'scheduled' || t.status === 'running') &&
          (confirmEnd ? (
            <span class="confirm-inline">
              <button type="button" class="btn btn-danger" disabled={busy} onClick={() => void act(() => tournamentsApi.end(t.id), t.status === 'scheduled' ? 'Tournament cancelled.' : 'No new pairings: it ends when the current games finish.')}>
                {t.status === 'scheduled' ? 'Cancel it' : 'End it'}
              </button>
              <button type="button" class="btn" onClick={() => setConfirmEnd(false)}>
                Keep going
              </button>
            </span>
          ) : (
            <button type="button" class="btn btn-quiet" onClick={() => setConfirmEnd(true)}>
              <Icon node={CircleStop} size={14} /> {t.status === 'scheduled' ? 'Cancel tournament' : t.kind === 'arena' ? 'End early' : 'End after this round'}
            </button>
          ))}
      </div>
      {needTwo && t.status === 'scheduled' && <p class="muted small">Start unlocks once a second player joins. Share the link below.</p>}
      {(t.status === 'scheduled' || t.status === 'running') && (
        <form
          class="announce-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => tournamentsApi.announce(t.id, note), note.trim() ? 'Announcement sent to every player.' : 'Announcement cleared.');
          }}
        >
          <input class="text-input" maxLength={280} value={note} placeholder="Pin a note for every player: rules, a break, prizes…" onInput={(e) => setNote((e.target as HTMLInputElement).value)} aria-label="Announcement" />
          <button type="submit" class="btn" disabled={busy || note.trim() === (t.announcement ?? '')}>
            <Icon node={Megaphone} size={14} /> {note.trim() ? 'Post' : 'Clear'}
          </button>
        </form>
      )}
    </section>
  );
}

function share(t: Tournament): void {
  const url = tournamentUrl(t.id);
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
  if (nav.share && matchMedia('(pointer: coarse)').matches) {
    void nav.share({ title: t.name, text: `Join ${t.name} on Kilnmate`, url }).catch(() => undefined);
    return;
  }
  void navigator.clipboard?.writeText(url).then(
    () => toast('Invite link copied.', 'success'),
    () => toast(url),
  );
}

function DetailView({ id }: { id: string }): JSX.Element {
  const [d, setD] = useState<TournamentDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const pairing = useRef(false);
  const lastGame = useRef<string | null | undefined>(undefined);
  const now = useServerNow(d?.server_now);
  const fresh = route.value.query.get('new') === '1';

  const load = async () => {
    try {
      const data = await tournamentsApi.get(id);
      if (!data) setMissing(true);
      else setD(data);
    } catch {
      /* keep the last state on a network blip */
    }
  };

  useEffect(() => {
    ensureUserChannel();
    lastGame.current = undefined;
    void load();
    const t = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(t);
  }, [id, session.value?.user.id]);

  // Paired while watching this page: go straight to the board.
  useEffect(() => {
    if (!d) return;
    if (lastGame.current === null && d.my_game && d.tournament.status === 'running') navigate(`/game/${d.my_game}`);
    lastGame.current = d.my_game;
  }, [d?.my_game]);

  // Arena: while joined and idle, ask the server for an opponent.
  useEffect(() => {
    if (!d || d.tournament.kind !== 'arena' || d.tournament.status !== 'running' || !d.joined || d.my_game) return;
    const t = window.setInterval(async () => {
      if (pairing.current) return;
      pairing.current = true;
      try {
        const gid = await tournamentsApi.arenaPair(id);
        if (gid) navigate(`/game/${gid}`);
      } catch {
        /* retry on the next tick */
      } finally {
        pairing.current = false;
      }
    }, 3000);
    return () => window.clearInterval(t);
  }, [d?.tournament.status, d?.joined, d?.my_game]);

  if (missing) {
    return (
      <section class="ledger">
        <h1 class="ledger-title">Tournament not found</h1>
        <p class="ledger-lede">The link may be wrong, or the tournament was removed.</p>
        <a class="btn" href={href('/tournaments')}>
          All tournaments
        </a>
      </section>
    );
  }
  if (!d) return <section class="ledger"><p class="muted">Loading…</p></section>;

  const t = d.tournament;
  const open = t.status === 'scheduled' || t.status === 'running';
  const canJoin = open && (t.kind === 'arena' || t.status === 'scheduled');
  const full = t.max_players !== null && t.players_count >= t.max_players && !d.joined;
  const join = async () => {
    if (!session.value) return void signInWithGoogle();
    try {
      if (d.joined) await tournamentsApi.leave(id);
      else await tournamentsApi.join(id);
      await load();
      if (!d.joined) toast(t.status === 'running' ? 'You are in. Finding you an opponent…' : `You are in. ${t.starts_at ? 'You will get a reminder before the start.' : 'Stay close: the host starts it.'}`, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const remove = async (s: Standing) => {
    try {
      await tournamentsApi.remove(id, s.user_id);
      toast(`${s.username} was removed.`);
      setConfirmRemove(null);
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const podium = t.status === 'finished' ? d.standings.slice(0, 3) : [];
  const me = d.standings.find((s) => s.user_id === userId.value);
  const tbLabel = t.kind === 'swiss' ? 'BH' : t.kind === 'roundrobin' ? 'SB' : null;
  const tbTitle = t.kind === 'swiss' ? 'Buchholz: the sum of your opponents’ scores. Breaks ties.' : 'Sonneborn-Berger: opponents’ scores weighted by your result against them. Breaks ties.';
  const leaveLabel = t.status === 'running' ? (t.kind === 'arena' ? 'Pause' : 'Withdraw') : 'Leave';

  return (
    <section class="ledger t-detail" aria-label={t.name}>
      <a class="back-link" href={href('/tournaments')}>
        <Icon node={ChevronLeft} size={14} /> Tournaments
      </a>
      <header class="ledger-head">
        <p class="section-label">
          {KIND_LABEL[t.kind]} · {t.rated ? 'rated' : 'casual'}
          {t.visibility === 'private' && ' · invite only'}
          {t.status === 'cancelled' && ' · cancelled'}
          {t.status === 'finished' && ' · finished'}
        </p>
        <h1 class="ledger-title">{t.name}</h1>
        <p class="ledger-lede">
          <span class="mono">{tournamentTc(t)}</span>
          {t.kind === 'arena' && t.duration_min ? ` · ${t.duration_min} min` : t.kind === 'swiss' ? ` · ${t.rounds} rounds` : t.status === 'running' || t.status === 'finished' ? ` · ${t.rounds} rounds` : ''}
          {' · '}
          {t.players_count}
          {t.max_players ? ` of ${t.max_players}` : ''} players
          {(t.min_rating || t.max_rating) && ` · ${t.category} ${t.min_rating ?? ''}${t.min_rating && t.max_rating ? '–' : t.min_rating ? '+' : 'up to '}${t.max_rating ?? ''}`}
          {' · '}
          {t.host_name ? `hosted by ${t.host_name}` : 'by Kilnmate'}
        </p>
        {t.description && <p class="t-description">{t.description}</p>}
      </header>

      {fresh && d.is_host && t.status === 'scheduled' && (
        <div class="t-callout">
          <p>
            <b>Your tournament is ready.</b> Send the link to the players you want; {t.visibility === 'public' ? 'it is also listed for everyone.' : 'only people with it can find it.'}
          </p>
          <div class="t-share-row">
            <input class="text-input mono" readOnly value={tournamentUrl(t.id)} onFocus={(e) => (e.target as HTMLInputElement).select()} aria-label="Invite link" />
            <button type="button" class="btn btn-primary" onClick={() => share(t)}>
              <Icon node={Share2} size={15} /> Copy link
            </button>
          </div>
        </div>
      )}

      {t.announcement && (
        <div class="t-announcement" role="note">
          <Icon node={Megaphone} size={15} />
          <p>{t.announcement}</p>
        </div>
      )}

      <div class="t-top">
        <StatusPanel d={d} now={now} />
        <div class="t-actions">
          {d.my_game && (
            <a class="btn btn-primary btn-tall" href={href(`/game/${d.my_game}`)}>
              Go to your game
            </a>
          )}
          {canJoin && !d.my_game && !d.banned && (
            <button type="button" class={`btn btn-tall${d.joined ? '' : ' btn-primary'}`} disabled={!d.joined && full} onClick={() => void join()}>
              {d.joined ? (
                <>
                  {t.kind === 'arena' && t.status === 'running' && <Icon node={Pause} size={15} />} {leaveLabel}
                </>
              ) : !session.value ? (
                'Sign in to join'
              ) : full ? (
                'Full'
              ) : d.entered && t.status === 'running' ? (
                'Resume'
              ) : (
                'Join'
              )}
            </button>
          )}
          {d.banned && <p class="muted small">The host removed you from this tournament.</p>}
          {d.joined && t.status === 'running' && t.kind === 'arena' && !d.my_game && (
            <span class="seek-status">
              <span class="seek-pulse" aria-hidden="true" /> Finding you an opponent. Keep this page open.
            </span>
          )}
          {d.joined && t.status === 'running' && t.kind !== 'arena' && !d.my_game && <span class="muted small">Your game for this round is done. The next round starts as soon as the last game ends.</span>}
          {d.joined && t.status === 'scheduled' && <span class="muted small">You are in. Your first game opens on its own when it starts.</span>}
          {open && (
            <button type="button" class="btn btn-quiet" onClick={() => share(t)}>
              <Icon node={Share2} size={14} /> Invite
            </button>
          )}
        </div>
      </div>

      {d.is_host && open && <HostTools d={d} reload={load} />}

      {me && t.status === 'finished' && (
        <p class="t-my-result">
          You finished <b>{me.rank}{me.rank === 1 ? 'st' : me.rank === 2 ? 'nd' : me.rank === 3 ? 'rd' : 'th'}</b> of {d.standings.length} with <b class="mono">{formatScore(me.score)}</b> points.
        </p>
      )}

      {podium.length > 0 && (
        <ol class="podium">
          {podium.map((s) => (
            <li key={s.user_id} class={`podium-step rank-${s.rank}`}>
              {s.rank === 1 && <Icon node={Trophy} size={18} class="podium-trophy" />}
              <Avatar player={{ name: s.username, avatar: s.avatar_url ?? undefined }} size={40} />
              <span>{s.username}</span>
              <span class="mono">{formatScore(s.score)}</span>
            </li>
          ))}
        </ol>
      )}

      {d.games.length > 0 && (
        <section class="ledger-section">
          <h2 class="section-label">{t.kind === 'arena' ? `Playing now · ${d.games.length}` : t.status === 'finished' ? `Final round` : `Round ${t.current_round} pairings`}</h2>
          <ul class="pairing-list">
            {d.games.map((g) => (
              <GameRow key={g.id} g={g} />
            ))}
          </ul>
        </section>
      )}

      <section class="ledger-section">
        <h2 class="section-label">Standings</h2>
        {d.standings.length ? (
          <table class="data-table standings-table">
            <thead>
              <tr>
                <th class="num">#</th>
                <th>Player</th>
                <th class="hide-narrow">{t.kind === 'arena' ? 'Recent' : 'Results'}</th>
                <th class="num">Score</th>
                {tbLabel && (
                  <th class="num" title={tbTitle}>
                    {tbLabel}
                  </th>
                )}
                {d.is_host && open && <th class="num" aria-label="Remove" />}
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
                    <span class="muted small mono t-rating"> {Math.round(s.rating)}</span>
                    {s.fire && (
                      <span class="fire" title="On fire: double points">
                        <Icon node={Flame} size={13} />
                      </span>
                    )}
                    {s.withdrawn && <span class="tag">{t.kind === 'arena' && open ? 'paused' : 'withdrew'}</span>}
                  </td>
                  <td class="hide-narrow">
                    <ResultChips s={s} kind={t.kind} />
                  </td>
                  <td class="num mono score">{t.kind === 'arena' ? s.score : formatScore(s.score)}</td>
                  {tbLabel && <td class="num mono muted">{s.tiebreak === null ? '' : formatScore(s.tiebreak)}</td>}
                  {d.is_host && open && (
                    <td class="num">
                      {s.user_id !== userId.value &&
                        (confirmRemove === s.user_id ? (
                          <span class="confirm-inline">
                            <button type="button" class="btn btn-small btn-danger" onClick={() => void remove(s)}>
                              Remove
                            </button>
                            <button type="button" class="btn btn-small" onClick={() => setConfirmRemove(null)}>
                              No
                            </button>
                          </span>
                        ) : (
                          <button type="button" class="util-btn icon-btn" title={`Remove ${s.username}`} aria-label={`Remove ${s.username}`} onClick={() => setConfirmRemove(s.user_id)}>
                            <Icon node={UserMinus} size={14} />
                          </button>
                        ))}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="muted">No players yet. {open ? 'Be the first, or share the invite link.' : ''}</p>
        )}
      </section>

      <p class="muted small t-rules">
        <b>{KIND_LABEL[t.kind]}.</b> {KIND_INFO[t.kind].line}
        {t.kind !== 'arena' && ' A player who does not make a first move within 45 seconds loses that game by forfeit, so rounds never stall.'}
        {t.kind === 'arena' && ' Miss a game and you are paused until you come back.'}
      </p>
    </section>
  );
}

function EditView({ id }: { id: string }): JSX.Element {
  const [t, setT] = useState<Tournament | null>(null);
  useEffect(() => {
    void tournamentsApi.get(id).then((d) => {
      if (!d || !d.is_host || d.tournament.status !== 'scheduled') navigate(`/tournament/${id}`, { replace: true });
      else setT(d.tournament);
    });
  }, [id]);
  return t ? <TournamentForm existing={t} /> : <section class="ledger"><p class="muted">Loading…</p></section>;
}

export function TournamentsView({ id, mode }: { id?: string; mode?: 'new' | 'edit' }): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, [id, mode]);
  useEffect(() => {
    showIdleBoard('spectate');
  }, []);
  if (mode === 'new') return <TournamentForm />;
  if (id && mode === 'edit') return <EditView id={id} />;
  return id ? <DetailView id={id} /> : <List />;
}

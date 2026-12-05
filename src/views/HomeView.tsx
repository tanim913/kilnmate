import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Bot, Swords, Users, Puzzle, GraduationCap, Trophy, ChevronRight, Link2, Play as PlayIcon, Crown } from 'lucide';
import { Icon } from '../ui/Icon';
import { TC_PRESETS, parseTcId, categoryOf, tcLabel } from '../../shared/timeControl';
import { lobbyRated, lobbyTc } from '../app/lobbyState';
import { navigate, href } from '../app/router';
import { useStage, DOCK_WIDTH } from './useStage';
import { game, gameInProgress, type GameDriver } from '../game/GameController';
import { railContent } from '../app/store';
import { session, ratingFor, signInWithGoogle } from '../net/auth';
import { onlineAvailable } from '../net/supabase';
import { matchmaking, startSeek, cancelSeek, createChallengeLink, liveCounts } from '../net/lobby';
import type { RiveModeWidget } from '../motion/RiveModeWidget';
import { lastOnlineGame } from '../net/onlineGame';
import { listLocalGames } from '../game/archive';
import { dailyPuzzleMeta } from '../puzzles/puzzleData';
import { nextLesson } from '../learn/lessons';

/** Morphy's Opera Game (1858) replays on the board behind the lobby. */
const OPERA = 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#'.split(' ');

function useFeaturedGame(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const driver: GameDriver = { kind: 'spectate', canMove: () => false };
    let i = 0;
    let timer = 0;
    const begin = () => {
      game.start({
        driver,
        players: { w: { name: 'Paul Morphy' }, b: { name: 'Duke & Count' } },
        title: 'The Opera Game · Paris 1858',
      });
      i = 0;
      timer = window.setTimeout(step, 1600);
    };
    const step = () => {
      if (game.driver !== driver) return;
      if (i >= OPERA.length) {
        timer = window.setTimeout(begin, 7000);
        return;
      }
      const rec = game.engine.makeMoveSan(OPERA[i++]);
      if (rec) {
        game.version.value++;
        game.lastEvent.value = { ply: rec.ply, rec };
      }
      timer = window.setTimeout(step, 2300);
    };
    begin();
    return () => window.clearTimeout(timer);
  }, [active]);
}

function RatedSwitch(): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const widgetRef = useRef<RiveModeWidget | null>(null);
  useEffect(() => {
    // Rive is a large chunk; the segmented control works without it, so load it after paint.
    let cancelled = false;
    let timer = 0;
    void import('../motion/RiveModeWidget').then(({ RiveModeWidget: Widget }) => {
      if (cancelled || !canvasRef.current) return;
      const w = new Widget({ canvas: canvasRef.current, onInteractiveToggle: (on) => (lobbyRated.value = on) });
      widgetRef.current = w;
      timer = window.setTimeout(() => w.syncBoolean(lobbyRated.value), 400);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      widgetRef.current?.dispose();
      widgetRef.current = null;
    };
  }, []);
  useEffect(() => {
    widgetRef.current?.syncBoolean(lobbyRated.value);
  }, [lobbyRated.value]);
  return (
    <div class="rated-row">
      <div class="rive-mode-wrap" data-ready="false" title="Rated / casual">
        <canvas ref={canvasRef} width={104} height={56} aria-hidden="true" />
      </div>
      <div class="seg" role="radiogroup" aria-label="Game type">
        <button type="button" role="radio" aria-checked={lobbyRated.value} class={`seg-btn${lobbyRated.value ? ' is-active' : ''}`} onClick={() => (lobbyRated.value = true)}>
          Rated
        </button>
        <button type="button" role="radio" aria-checked={!lobbyRated.value} class={`seg-btn${!lobbyRated.value ? ' is-active' : ''}`} onClick={() => (lobbyRated.value = false)}>
          Casual
        </button>
      </div>
    </div>
  );
}

function SeekStatus(): JSX.Element | null {
  const m = matchmaking.value;
  const [, force] = useState(0);
  useEffect(() => {
    if (!m.searching) return;
    const id = window.setInterval(() => force((x) => x + 1), 1000);
    return () => window.clearInterval(id);
  }, [m.searching]);
  if (!m.searching) return null;
  const secs = Math.floor((Date.now() - m.since) / 1000);
  return (
    <div class="seek-status" role="status">
      <span class="seek-pulse" aria-hidden="true" />
      <span>
        Finding an opponent · <span class="mono">{tcLabel(m.tc!)}</span> · <span class="mono">{secs}s</span>
        {m.range ? <span class="muted"> · ±{m.range}</span> : null}
      </span>
      <button type="button" class="btn btn-small" onClick={() => void cancelSeek()}>
        Cancel
      </button>
    </div>
  );
}

export function HomeView(): JSX.Element {
  const resuming = gameInProgress();
  useStage({ right: DOCK_WIDTH + 24, attract: !resuming, interactive: resuming }, [resuming]);
  useFeaturedGame(!resuming);
  const [linkBusy, setLinkBusy] = useState(false);

  useEffect(() => {
    railContent.value = resuming ? (
      <span class="notation-empty">Your game is still on the board</span>
    ) : (
      <span class="notation-empty">The Opera Game · Morphy, Paris 1858</span>
    );
  }, [resuming]);

  const tc = parseTcId(lobbyTc.value)!;
  const cat = categoryOf(tc);
  const myRating = ratingFor(cat);
  const counts = liveCounts.value;
  const lastGame = listLocalGames()[0];
  const daily = dailyPuzzleMeta();
  const lesson = nextLesson();

  const playOnline = () => {
    if (!session.value) {
      void signInWithGoogle();
      return;
    }
    void startSeek(tc, lobbyRated.value);
  };

  const challenge = async () => {
    if (!session.value) {
      void signInWithGoogle();
      return;
    }
    setLinkBusy(true);
    try {
      await createChallengeLink(tc, lobbyRated.value, 'random');
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <>
      {resuming && (
        <div class="resume-banner">
          <span>
            Game in progress: <b>{game.title.value || 'your game'}</b>
          </span>
          <button type="button" class="btn btn-primary btn-small" onClick={() => navigate(game.kind.value === 'online' ? `/game/${lastOnlineGame.id}` : game.kind.value === 'local' ? '/play/local' : '/play/bot')}>
            <Icon node={PlayIcon} size={14} /> Resume
          </button>
        </div>
      )}
      <aside class="dock lobby-dock" aria-label="Lobby">
        <div class="dock-body">
          <section class="lobby-section">
            <div class="section-head">
              <h2 class="dock-title">Play</h2>
              {myRating ? (
                <span class="mono muted" title={`${cat} rating`}>
                  {cat} {Math.round(myRating.rating)}
                </span>
              ) : (
                <span class="muted small">{cat}</span>
              )}
            </div>
            <div class="tc-grid" role="radiogroup" aria-label="Time control">
              {TC_PRESETS.filter((p) => p.id !== 'd1').map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={lobbyTc.value === p.id}
                  class={`tc-btn${lobbyTc.value === p.id ? ' is-active' : ''}`}
                  onClick={() => (lobbyTc.value = p.id)}
                >
                  <span class="mono">{p.label}</span>
                  <span class="tc-cat">{categoryOf(p.tc)}</span>
                </button>
              ))}
            </div>
            <RatedSwitch />
            <SeekStatus />
            {!matchmaking.value.searching && (
              <button type="button" class="btn btn-primary btn-block btn-tall" onClick={playOnline} disabled={!onlineAvailable}>
                <Icon node={Swords} size={17} />
                {session.value ? 'Play online' : 'Sign in to play online'}
              </button>
            )}
            {!onlineAvailable && <p class="muted small">Online play switches on once this build is connected to its server.</p>}
            <div class="action-list">
              <a class="action-row" href={href('/play/bot')}>
                <Icon node={Bot} />
                <span class="action-label">Play a bot</span>
                <span class="action-meta">400 – 3000</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </a>
              <button type="button" class="action-row" onClick={() => void challenge()} disabled={linkBusy || !onlineAvailable}>
                <Icon node={Link2} />
                <span class="action-label">Challenge a friend</span>
                <span class="action-meta">{linkBusy ? 'creating…' : 'invite link'}</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </button>
              <a class="action-row" href={href('/play/local')}>
                <Icon node={Users} />
                <span class="action-label">Pass &amp; play</span>
                <span class="action-meta">one device</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </a>
            </div>
          </section>

          <section class="lobby-section">
            <h3 class="section-label">Train</h3>
            <div class="action-list">
              <a class="action-row" href={href('/puzzles')}>
                <Icon node={Puzzle} />
                <span class="action-label">Puzzles</span>
                <span class="action-meta mono">{ratingFor('puzzle') ? Math.round(ratingFor('puzzle')!.rating) : 'rated'}</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </a>
              {daily && (
                <a class="action-row" href={href('/puzzles/daily')}>
                  <Icon node={Puzzle} />
                  <span class="action-label">Daily puzzle</span>
                  <span class="action-meta mono">{daily.rating}</span>
                  <Icon node={ChevronRight} size={15} class="chev" />
                </a>
              )}
              <a class="action-row" href={href(lesson ? `/learn/${lesson.id}` : '/learn')}>
                <Icon node={GraduationCap} />
                <span class="action-label">{lesson ? lesson.title : 'Learn'}</span>
                <span class="action-meta">{lesson ? 'next lesson' : 'all done'}</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </a>
              {lastGame && (
                <a class="action-row" href={href(`/review/local/${lastGame.id}`)}>
                  <Icon node={Swords} />
                  <span class="action-label">Review last game</span>
                  <span class="action-meta">{lastGame.players.w.name} – {lastGame.players.b.name}</span>
                  <Icon node={ChevronRight} size={15} class="chev" />
                </a>
              )}
            </div>
          </section>

          <section class="lobby-section">
            <h3 class="section-label">Compete</h3>
            <div class="action-list">
              <a class="action-row" href={href('/tournaments')}>
                <Icon node={Trophy} />
                <span class="action-label">Tournaments</span>
                <span class="action-meta">join one</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </a>
              <a class="action-row" href={href('/tournaments/new')}>
                <Icon node={Crown} />
                <span class="action-label">Host a tournament</span>
                <span class="action-meta">free</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </a>
              <a class="action-row" href={href('/leaderboard')}>
                <Icon node={Trophy} />
                <span class="action-label">Leaderboard</span>
                <span class="action-meta">top players</span>
                <Icon node={ChevronRight} size={15} class="chev" />
              </a>
            </div>
          </section>
        </div>
        <footer class="dock-foot mono">
          {counts ? (
            <span>
              {counts.playing} playing · {counts.online} online
            </span>
          ) : (
            <span>Stockfish 19 · runs on your device</span>
          )}
        </footer>
      </aside>
    </>
  );
}

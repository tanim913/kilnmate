import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Check, LogIn, LogOut, Palette, Settings as SettingsIcon, User, ListOrdered, X } from 'lucide';
import { route, navigate, href } from './router';
import { bundle, cmsOpen, effectiveTheme, themeOverride, stageBackground, railContent, loreWhisper, toasts } from './store';
import { effect } from '@preact/signals';
import { settings, updateSettings } from './settings';
import { Icon } from '../ui/Icon';
import { PieceSwatch } from '../ui/PieceSwatch';
import { PIECE_SETS, pieceColors } from './pieceSets';
import { Toasts, PerfOverlay, Avatar } from '../ui/hud';
import { isAdmin, profile, ratingFor, session, signInWithGoogle, signOut } from '../net/auth';
import { onlineAvailable } from '../net/supabase';
import { game } from '../game/GameController';
import { CmsStudio } from '../ui/CmsStudio';
import { HomeView } from '../views/HomeView';
import { PlayView } from '../views/PlayView';
import { AnalysisView } from '../views/AnalysisView';
import { ReviewView } from '../views/ReviewView';
import { PuzzlesView } from '../views/PuzzlesView';
import { LearnView } from '../views/LearnView';
import { SettingsView } from '../views/SettingsView';
import { ArchiveView } from '../views/ArchiveView';
import { OnlineGameView } from '../views/OnlineGameView';
import { ProfileView } from '../views/ProfileView';
import { LeaderboardView } from '../views/LeaderboardView';
import { WatchView } from '../views/WatchView';
import { TournamentsView } from '../views/TournamentsView';
import { ChallengeView } from '../views/ChallengeView';
import { OnboardingDialog } from '../views/OnboardingDialog';

const NAV: Array<{ id: string; label: string; path: string; match: string[] }> = [
  { id: 'play', label: 'Play', path: '/', match: ['', 'play', 'game', 'challenge'] },
  { id: 'puzzles', label: 'Puzzles', path: '/puzzles', match: ['puzzles'] },
  { id: 'learn', label: 'Learn', path: '/learn', match: ['learn', 'analysis', 'review'] },
  { id: 'watch', label: 'Watch', path: '/watch', match: ['watch'] },
  { id: 'compete', label: 'Compete', path: '/tournaments', match: ['tournaments', 'tournament', 'leaderboard'] },
];

function TurnPill(): JSX.Element {
  const r = route.value.parts[0] ?? '';
  const boardRoute = ['play', 'game', 'analysis', 'review', 'puzzles', 'learn', 'watch'].includes(r);
  const snap = game.liveSnapshot.value;
  const res = game.result.value;
  let label: string;
  if (res) {
    label = res.winner ? `${res.winner === 'w' ? 'White' : 'Black'} wins` : res.reason === 'abort' ? 'Aborted' : 'Draw';
  } else if (snap.inCheck) label = `${snap.turn === 'w' ? 'White' : 'Black'} in check`;
  else label = `${snap.turn === 'w' ? 'White' : 'Black'} to move`;
  return (
    <div class={`turn-status-pill${snap.inCheck && !res ? ' is-check' : ''}`} aria-live="polite" hidden={!boardRoute}>
      <span class={`turn-swatch${snap.turn === 'b' ? ' is-black' : ''}`} />
      <span>{label}</span>
      <span class="lottie-burst-slot" id="lottie-burst" aria-hidden="true" />
    </div>
  );
}

function UserChip(): JSX.Element {
  const [open, setOpen] = useState(false);
  const p = profile.value;
  if (!session.value) {
    return (
      <button type="button" class="btn btn-quiet" onClick={() => void signInWithGoogle()} disabled={!onlineAvailable} title={onlineAvailable ? 'Sign in with Google' : 'Online play is not configured on this build'}>
        <Icon node={LogIn} size={15} />
        <span>Sign in</span>
      </button>
    );
  }
  const blitz = ratingFor('blitz');
  return (
    <div class="user-chip-wrap">
      <button type="button" class="user-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Avatar player={{ name: p?.display_name || p?.username || '…', avatar: p?.avatar_url }} size={24} />
        <span class="user-chip-name">{p?.username ?? '…'}</span>
        {blitz && <span class="mono user-chip-rating">{Math.round(blitz.rating)}</span>}
      </button>
      {open && (
        <div class="menu" role="menu" onClick={() => setOpen(false)}>
          <a role="menuitem" href={href(`/profile/${p?.username ?? ''}`)}>
            <Icon node={User} size={15} /> Profile
          </a>
          <a role="menuitem" href={href('/games')}>
            <Icon node={ListOrdered} size={15} /> My games
          </a>
          <a role="menuitem" href={href('/settings')}>
            <Icon node={SettingsIcon} size={15} /> Settings
          </a>
          <button type="button" role="menuitem" onClick={() => void signOut()}>
            <Icon node={LogOut} size={15} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** Phones: the bottom rail (theme chips, settings) is hidden, so the header carries both. */
function AtmosphereMenu(): JSX.Element {
  const [open, setOpen] = useState(false);
  const b = bundle.value;
  const active = effectiveTheme.value;
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as Element).closest?.('.atmo-wrap')) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div class="atmo-wrap">
      <button type="button" class="util-btn icon-btn atmo-btn" aria-haspopup="menu" aria-expanded={open} aria-label="Atmosphere and settings" title="Atmosphere" onClick={() => setOpen(!open)}>
        <Icon node={Palette} size={18} />
      </button>
      {open && (
        <div class="menu atmo-menu" role="menu">
          <span class="menu-label">Atmosphere</span>
          {b?.themes.map((t) => (
            <button
              key={t.id}
              type="button"
              role="menuitemradio"
              aria-checked={t.id === active?.id}
              class={t.id === active?.id ? 'is-active' : ''}
              onClick={() => {
                themeOverride.value = null;
                updateSettings({ themeId: t.id });
                setOpen(false);
              }}
            >
              <span class="atmo-swatch" aria-hidden="true" style={{ '--swatch-a': t.lightSquare, '--swatch-b': t.darkSquare, '--swatch-accent': t.accentColor } as Record<string, string>} />
              <span class="atmo-name">{t.name}</span>
              {t.id === active?.id && <Icon node={Check} size={15} />}
            </button>
          ))}
          {active && (
            <>
              <span class="menu-label">Pieces</span>
              <div class="atmo-pieces" role="group" aria-label="Piece glaze">
                {[{ id: 'atmosphere', name: 'Atmosphere', set: null }, ...PIECE_SETS.map((p) => ({ id: p.id, name: p.name, set: p }))].map((o) => {
                  const c = pieceColors(o.set, active);
                  const on = settings.value.pieceSet === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={on}
                      aria-label={`${o.name} pieces`}
                      title={o.name}
                      class={on ? 'is-active' : ''}
                      onClick={() => updateSettings({ pieceSet: o.id })}
                    >
                      <PieceSwatch white={c.white} black={c.black} light={active.lightSquare} dark={active.darkSquare} size="sm" />
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <span class="menu-divider" aria-hidden="true" />
          <a role="menuitem" href={href('/settings')} onClick={() => setOpen(false)}>
            <Icon node={SettingsIcon} size={15} /> Settings
          </a>
        </div>
      )}
    </div>
  );
}

function TopChrome(): JSX.Element {
  const r = route.value.parts[0] ?? '';
  const theme = effectiveTheme.value;
  return (
    <header class="top-chrome">
      <div class="brand-cluster">
        <a class="brand-title" href={href('/')} aria-label="Kilnmate home">
          Kilnmate
        </a>
        <div class="atmosphere-pill" aria-live="polite">
          <span class="lottie-beacon" id="lottie-beacon" aria-hidden="true" />
          <span>{theme?.timeLabel ?? '…'}</span>
        </div>
        <TurnPill />
      </div>
      <div class="chrome-right">
        <nav class="primary-nav" aria-label="Main">
          {NAV.map((n) => (
            <a key={n.id} href={href(n.path)} class={`util-btn${n.match.includes(r) ? ' is-active' : ''}`} aria-current={n.match.includes(r) ? 'page' : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <div class="chrome-account">
          <AtmosphereMenu />
          <UserChip />
        </div>
      </div>
    </header>
  );
}

function ThemeRail(): JSX.Element {
  const b = bundle.value;
  const active = effectiveTheme.value;
  return (
    <footer class="bottom-rail" aria-label="Atmosphere and studio">
      <div class="rail-section rail-atmospheres" role="group" aria-label="Atmospheres">
        {b?.themes.map((t) => (
          <button
            key={t.id}
            type="button"
            class={`theme-chip${t.id === active?.id ? ' is-active' : ''}`}
            title={t.name}
            onClick={() => {
              themeOverride.value = null;
              updateSettings({ themeId: t.id });
            }}
          >
            {t.shortLabel}
          </button>
        ))}
      </div>
      <div class="rail-divider" aria-hidden="true" />
      <div class="rail-section rail-notation">
        <RailMessage />
      </div>
      <div class="rail-divider" aria-hidden="true" />
      <div class="rail-section rail-cms">
        <a class="util-btn icon-btn" href={href('/settings')} aria-label="Settings" title="Settings">
          <Icon node={SettingsIcon} />
        </a>
        {/* Content editor (themes, shaders, piece notes, lessons): for admins, not players. */}
        {(isAdmin.value || import.meta.env.DEV) && (
          <button type="button" class="cms-trigger-btn" aria-expanded={cmsOpen.value} onClick={() => (cmsOpen.value = !cmsOpen.value)}>
            CMS Studio
          </button>
        )}
      </div>
    </footer>
  );
}

/**
 * Desktop status line: the latest message, else a piece note, else whatever the view put there
 * (opening name, hints). Messages live here so nothing floats over the board or a panel's buttons;
 * phones (no rail) keep the floating toast stack.
 */
function RailMessage(): JSX.Element {
  const list = toasts.value;
  const t = list[list.length - 1];
  if (t) {
    return (
      <span class={`rail-toast is-${t.kind}`} role="status">
        <span class="rail-toast-dot" aria-hidden="true" />
        <span class="rail-toast-text" title={t.text}>
          {t.text}
        </span>
        {t.action && (
          <button type="button" class="btn btn-small" onClick={t.action.run}>
            {t.action.label}
          </button>
        )}
        <button type="button" class="util-btn icon-btn rail-toast-close" aria-label="Dismiss" onClick={() => (toasts.value = toasts.value.filter((x) => x.id !== t.id))}>
          <Icon node={X} size={13} />
        </button>
      </span>
    );
  }
  const l = loreWhisper.value;
  if (l) {
    return (
      <span class="rail-lore" title={`${l.title}: ${l.text}`}>
        <span class="rail-lore-name">{l.title}</span>
        <span class="rail-lore-text">{l.text}</span>
      </span>
    );
  }
  return <>{railContent.value}</>;
}

/** Lottie beacon (thinking / check tempo) and capture burst, driven by game state. */
function useLottieBridge(): void {
  useEffect(() => {
    const beacon = document.getElementById('lottie-beacon');
    const burst = document.getElementById('lottie-burst');
    if (!beacon || !burst) return;
    let layer: import('../motion/LottieEffects').LottieMotionLayer | null = null;
    let stop1: (() => void) | null = null;
    let cancelled = false;
    void import('../motion/LottieEffects').then(({ LottieMotionLayer }) => {
      if (cancelled) return;
      layer = new LottieMotionLayer(beacon, burst);
      stop1 = effect(() => {
        const ev = game.lastEvent.value;
        const p = game.players.value;
        const thinking = Boolean(p.w.status || p.b.status);
        layer?.setThinking(thinking, game.liveSnapshot.value.inCheck);
        if (ev?.rec.captured) layer?.triggerBurst();
      });
    });
    return () => {
      cancelled = true;
      stop1?.();
      layer?.dispose();
    };
  }, []);
}

function CurrentView(): JSX.Element {
  const [first, second] = route.value.parts;
  switch (first) {
    case undefined:
      return <HomeView />;
    case 'play':
      return <PlayView mode={second === 'local' ? 'local' : 'bot'} />;
    case 'game':
      return <OnlineGameView id={second} />;
    case 'challenge':
      return <ChallengeView code={second} />;
    case 'analysis':
      return <AnalysisView />;
    case 'review':
      return <ReviewView source={second} id={route.value.parts[2]} />;
    case 'puzzles':
      return <PuzzlesView mode={second} />;
    case 'learn':
      return <LearnView lessonId={second} />;
    case 'settings':
      return <SettingsView />;
    case 'games':
      return <ArchiveView />;
    case 'profile':
      return <ProfileView username={second} />;
    case 'leaderboard':
      return <LeaderboardView />;
    case 'watch':
      return <WatchView gameId={second} />;
    case 'tournaments':
    case 'tournament':
      return <TournamentsView id={first === 'tournament' ? second : undefined} mode={first === 'tournaments' && second === 'new' ? 'new' : first === 'tournament' && route.value.parts[2] === 'edit' ? 'edit' : undefined} />;
    default:
      return <NotFound />;
  }
}

function NotFound(): JSX.Element {
  useEffect(() => {
    stageBackground.value = false;
  }, []);
  return (
    <section class="ledger">
      <h2 class="ledger-title">Nothing here</h2>
      <p class="ledger-lede">That page doesn't exist. The board is still warm, though.</p>
      <button type="button" class="btn btn-primary" onClick={() => navigate('/')}>
        Back to the lobby
      </button>
    </section>
  );
}

export function App(): JSX.Element {
  void settings.value;
  useLottieBridge();
  const first = route.value.parts[0] ?? 'home';
  useEffect(() => {
    document.documentElement.dataset.route = first;
  }, [first]);
  return (
    <>
      <TopChrome />
      <CurrentView />
      <ThemeRail />
      {cmsOpen.value && (isAdmin.value || import.meta.env.DEV) && <CmsStudio />}
      <OnboardingDialog />
      <Toasts />
      <PerfOverlay />
    </>
  );
}

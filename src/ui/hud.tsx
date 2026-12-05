import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Color, PieceSymbol } from 'chess.js';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FlipVertical2, Lock, LockOpen, X } from 'lucide';
import { Icon } from './Icon';
import { PIECE_PATHS, sortCapturedPieces, sumMaterial } from './pieceIcons';
import { game, type PlayerInfo } from '../game/GameController';
import { formatClock } from '../../shared/timeControl';
import { settings, updateSettings } from '../app/settings';
import { sceneRef, toasts } from '../app/store';

export function PieceGlyph({ type, color, size = 18 }: { type: PieceSymbol; color: Color; size?: number }): JSX.Element {
  return (
    <svg class={`piece-glyph is-${color === 'w' ? 'white' : 'black'}-piece`} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={PIECE_PATHS[type]} />
    </svg>
  );
}

export function Avatar({ player, size = 32 }: { player: PlayerInfo; size?: number }): JSX.Element {
  const initial = (player.name || '?').trim().charAt(0).toUpperCase();
  return (
    <span class={`avatar${player.isBot ? ' is-bot' : ''}`} style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.45)}px` }}>
      {player.avatar ? <img src={player.avatar} alt="" referrerpolicy="no-referrer" loading="lazy" /> : <span>{initial}</span>}
    </span>
  );
}

function CapturedRow({ pieces, victim, lead }: { pieces: PieceSymbol[]; victim: Color; lead: number }): JSX.Element | null {
  if (!pieces.length && lead <= 0) return null;
  const sorted = sortCapturedPieces(pieces);
  return (
    <span class="captured-row">
      {sorted.map((p, i) => (
        <span key={i} class={`captured-slot${i > 0 && sorted[i - 1] === p ? ' is-same-kind' : ''}`}>
          <PieceGlyph type={p} color={victim} size={17} />
        </span>
      ))}
      {lead > 0 && <span class="captured-lead">+{lead}</span>}
    </span>
  );
}

export function ClockFace({ color }: { color: Color }): JSX.Element | null {
  const clock = game.clock.value;
  if (!clock.enabled) return null;
  const ms = game.clockDisplay.value[color];
  const running = clock.running === color && !game.result.value;
  const low = ms < 20_000;
  return (
    <span class={`clock${running ? ' is-running' : ''}${low ? ' is-low' : ''}`} role="timer" aria-label={`${color === 'w' ? 'White' : 'Black'} clock`}>
      {formatClock(ms)}
    </span>
  );
}

/** Player card anchored at the board edge: avatar, name, rating, material, clock. */
export function PlayerCard({ color, position }: { color: Color; position: 'top' | 'bottom' }): JSX.Element {
  const p = game.players.value[color];
  const snap = game.snapshot.value;
  const mine = color === 'w' ? snap.capturedByWhite : snap.capturedByBlack;
  const theirs = color === 'w' ? snap.capturedByBlack : snap.capturedByWhite;
  const lead = sumMaterial(mine) - sumMaterial(theirs);
  const toMove = game.liveSnapshot.value.turn === color && !game.result.value;
  return (
    <div class={`player-card is-${position}${toMove ? ' is-to-move' : ''}`}>
      <Avatar player={p} />
      <div class="player-meta">
        <div class="player-line">
          <span class={`player-swatch is-${color === 'w' ? 'white' : 'black'}`} aria-hidden="true" />
          <span class="player-name">{p.name}</span>
          {p.rating !== undefined && (
            <span class="player-rating">
              {Math.round(p.rating)}
              {p.provisional ? '?' : ''}
            </span>
          )}
        </div>
        <div class="player-sub">
          {p.status ? <span class="player-status">{p.status}</span> : <CapturedRow pieces={mine} victim={color === 'w' ? 'b' : 'w'} lead={lead} />}
        </div>
      </div>
      <ClockFace color={color} />
    </div>
  );
}

export function BoardPlayers(): JSX.Element {
  const top: Color = game.orientation.value === 'w' ? 'b' : 'w';
  const bottom: Color = top === 'w' ? 'b' : 'w';
  return (
    <>
      <PlayerCard color={top} position="top" />
      <PlayerCard color={bottom} position="bottom" />
    </>
  );
}

export function NavButtons({ extra }: { extra?: JSX.Element }): JSX.Element {
  const ply = game.currentPly();
  const max = game.liveSnapshot.value.ply;
  return (
    <div class="nav-buttons" role="group" aria-label="Move navigation">
      <button type="button" class="util-btn icon-btn" aria-label="First move" disabled={ply === 0} onClick={() => game.navigate('start')}>
        <Icon node={ChevronsLeft} />
      </button>
      <button type="button" class="util-btn icon-btn" aria-label="Previous move" disabled={ply === 0} onClick={() => game.navigate('prev')}>
        <Icon node={ChevronLeft} />
      </button>
      <button type="button" class="util-btn icon-btn" aria-label="Next move" disabled={ply >= max} onClick={() => game.navigate('next')}>
        <Icon node={ChevronRight} />
      </button>
      <button type="button" class="util-btn icon-btn" aria-label="Last move" disabled={ply >= max} onClick={() => game.navigate('end')}>
        <Icon node={ChevronsRight} />
      </button>
      {extra}
    </div>
  );
}

export function CameraCluster(): JSX.Element {
  const s = settings.value;
  const presets: Array<[typeof s.cameraPreset, string]> = [
    ['player', 'Player'],
    ['studio', 'Studio'],
    ['top', 'Top'],
    ['low', 'Low'],
    ['flat', 'Flat'],
  ];
  return (
    <div class="camera-cluster" role="group" aria-label="Camera">
      <div class="camera-presets">
        {presets.map(([id, label]) => (
          <button
            key={id}
            type="button"
            class={`util-btn${s.cameraPreset === id && !s.cameraPose ? ' is-active' : ''}`}
            aria-pressed={s.cameraPreset === id && !s.cameraPose}
            onClick={() => {
              sceneRef.current?.setCameraPreset(id);
              updateSettings({ cameraPreset: id, cameraPose: null });
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div class="camera-presets camera-tools">
        <button
          type="button"
          class={`util-btn icon-btn${s.cameraLocked ? ' is-active' : ''}`}
          aria-pressed={s.cameraLocked}
          title={s.cameraLocked ? 'Unlock camera' : 'Lock this view'}
          aria-label={s.cameraLocked ? 'Unlock camera' : 'Lock this view'}
          onClick={() =>
            s.cameraLocked
              ? updateSettings({ cameraLocked: false, cameraPose: null })
              : updateSettings({ cameraLocked: true, cameraPose: sceneRef.current?.captureCameraPose() ?? null })
          }
        >
          <Icon node={s.cameraLocked ? Lock : LockOpen} />
        </button>
        <button type="button" class="util-btn icon-btn" title="Flip board (F)" aria-label="Flip board" onClick={() => game.flip()}>
          <Icon node={FlipVertical2} />
        </button>
      </div>
    </div>
  );
}

export function EvalBar({ cp, mate }: { cp: number; mate?: number | null }): JSX.Element {
  // White-POV cp; map through a logistic so ±600 fills most of the bar.
  const whiteShare = mate != null ? (mate > 0 ? 1 : mate < 0 ? 0 : cp > 0 ? 1 : 0) : 1 / (1 + Math.exp(-cp / 260));
  const flipped = game.orientation.value === 'b';
  const label =
    mate != null && mate !== 0 ? `M${Math.abs(mate)}` : Math.abs(cp) >= 100000 ? '#' : (Math.abs(cp) / 100).toFixed(1);
  const whiteAhead = mate != null ? mate > 0 : cp >= 0;
  return (
    <div class={`eval-bar${flipped ? ' is-flipped' : ''}`} role="meter" aria-label="Evaluation" aria-valuenow={cp}>
      <div class="eval-fill" style={{ height: `${(whiteShare * 100).toFixed(1)}%` }} />
      <span class={`eval-label ${whiteAhead ? 'is-white' : 'is-black'}`}>{label}</span>
    </div>
  );
}

export function PromotionDialog(): JSX.Element | null {
  const pending = game.pendingPromotion.value;
  if (!pending) return null;
  const color = game.liveSnapshot.value.turn;
  const pieces: PieceSymbol[] = ['q', 'r', 'b', 'n'];
  const names: Record<string, string> = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
  return (
    <div class="promotion-overlay" role="dialog" aria-modal="true" aria-label="Choose promotion piece" onClick={(e) => e.target === e.currentTarget && game.choosePromotion(null)}>
      <div class="promotion-panel">
        <div class="panel-head">
          <p class="promotion-title">Promote pawn</p>
          <button type="button" class="util-btn icon-btn" aria-label="Cancel promotion" onClick={() => game.choosePromotion(null)}>
            <Icon node={X} />
          </button>
        </div>
        <div class="promotion-choices">
          {pieces.map((p) => (
            <button key={p} type="button" class="promo-btn" onClick={() => game.choosePromotion(p)} autoFocus={p === 'q'}>
              <PieceGlyph type={p} color={color} size={28} />
              <span>{names[p]}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ConfirmMoveBar(): JSX.Element | null {
  const p = game.pendingConfirm.value;
  if (!p) return null;
  return (
    <div class="confirm-bar" role="alertdialog" aria-label="Confirm move">
      <span>
        Play <b class="mono">{p.from}–{p.to}</b>?
      </span>
      <button type="button" class="btn btn-primary" onClick={() => game.confirmPending(true)}>
        Confirm
      </button>
      <button type="button" class="btn" onClick={() => game.confirmPending(false)}>
        Cancel
      </button>
    </div>
  );
}

export function Toasts(): JSX.Element {
  return (
    <div class="toast-stack" aria-live="polite">
      {toasts.value.map((t) => (
        <div key={t.id} class={`toast is-${t.kind}`}>
          <span>{t.text}</span>
          {t.action && (
            <button type="button" class="btn btn-small" onClick={t.action.run}>
              {t.action.label}
            </button>
          )}
          <button type="button" class="util-btn icon-btn toast-close" aria-label="Dismiss" onClick={() => (toasts.value = toasts.value.filter((x) => x.id !== t.id))}>
            <Icon node={X} size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function PerfOverlay(): JSX.Element | null {
  const [stats, setStats] = useState<ReturnType<NonNullable<typeof sceneRef.current>['getStats']> | null>(null);
  const on = settings.value.perfOverlay || new URLSearchParams(location.search).has('perf');
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setStats(sceneRef.current?.getStats() ?? null), 500);
    return () => window.clearInterval(id);
  }, [on]);
  if (!on || !stats) return null;
  return (
    <div class="perf-overlay mono" aria-hidden="true">
      {stats.fps} fps · {stats.drawCalls} draws · {(stats.triangles / 1000).toFixed(0)}k tris · dpr {stats.dpr} · {stats.tier}
    </div>
  );
}

/** Keyboard: ← → navigate, ↑ ↓ start/end, F flips. Ignores typing in inputs. */
export function useBoardKeys(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'ArrowLeft') game.navigate('prev');
      else if (e.key === 'ArrowRight') game.navigate('next');
      else if (e.key === 'ArrowUp' || e.key === 'Home') game.navigate('start');
      else if (e.key === 'ArrowDown' || e.key === 'End') game.navigate('end');
      else if (e.key === 'f' || e.key === 'F') game.flip();
      else if (e.key === 'Escape') {
        game.selected.value = null;
        game.cancelPremoves();
      }
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}

/** Measures an element and reports its size (used for stage insets). */
export function useElementSize<T extends HTMLElement>(): [preact.RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

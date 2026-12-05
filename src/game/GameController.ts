import { batch, computed, effect, signal } from '@preact/signals';
import type { Color, PieceSymbol, Square } from 'chess.js';
import {
  ChessMatchEngine,
  hasMatingMaterial,
  parseUci,
  type BoardPiece,
  type ChessSnapshot,
  type GameResult,
  type MoveRecord,
} from '../chess/engine';
import type { BoardArrow } from '../webgl/ArrowLayer';
import type { MoveBadge } from '../webgl/MoveBadgeLayer';
import type { ChessScene } from '../webgl/ChessScene';
import { MAX_PREMOVES, applyPremoves, premoveCastling, premoveTargets, type Premove } from '../chess/premove';
import { settings } from '../app/settings';
import { haptic, playSound } from '../audio/sound';

export type SessionKind = 'local' | 'bot' | 'online' | 'analysis' | 'review' | 'puzzle' | 'lesson' | 'spectate';

export interface PlayerInfo {
  id?: string;
  name: string;
  rating?: number;
  provisional?: boolean;
  avatar?: string | null;
  country?: string | null;
  isBot?: boolean;
  /** Short status under the name ("thinking…", "disconnected"). */
  status?: string;
}

export interface ClockState {
  enabled: boolean;
  w: number;
  b: number;
  incrementMs: number;
  running: Color | null;
  /** performance.now() when the running clock last started. */
  since: number;
}

/** Mode-specific behaviour plugged into the controller. */
export interface GameDriver {
  kind: SessionKind;
  /** May the local user move pieces of `color` right now? */
  canMove(color: Color): boolean;
  /** May the local user queue a premove for `color` (opponent to move)? */
  canPremove?(color: Color): boolean;
  /** Called after a user move was applied locally. Return false to roll it back. */
  onUserMove?(rec: MoveRecord): void | boolean;
  /** Clock flag detection is local unless the driver owns clocks (online). */
  ownsClock?: boolean;
  /** Free navigation through history allowed while the game is live. */
  allowNavigation?: boolean;
  /** Called whenever the user navigates in history (analysis/review sync). */
  onNavigate?(ply: number): void;
  onGameOver?(result: GameResult): void;
  detach?(): void;
  /** A placeholder session (board shown behind a setup panel). */
  idle?: boolean;
}

/** A board that only displays (behind setup panels, lobby). */
export function idleDriver(kind: SessionKind): GameDriver {
  return { kind, canMove: () => false, idle: true };
}

const NO_CLOCK: ClockState = { enabled: false, w: 0, b: 0, incrementMs: 0, running: null, since: 0 };

export class GameController {
  readonly engine = new ChessMatchEngine();
  private scene: ChessScene | null = null;
  driver: GameDriver | null = null;

  /** Bumps on every engine mutation so computed snapshots refresh. */
  readonly version = signal(0);
  readonly kind = signal<SessionKind>('local');
  readonly viewPly = signal<number | null>(null);
  readonly selected = signal<Square | null>(null);
  readonly pendingPromotion = signal<{ from: Square; to: Square } | null>(null);
  readonly pendingConfirm = signal<{ from: Square; to: Square; promotion?: PieceSymbol } | null>(null);
  /** Queued premoves, played one per opponent move, in order. */
  readonly premoves = signal<Premove[]>([]);
  readonly result = signal<GameResult | null>(null);
  readonly players = signal<{ w: PlayerInfo; b: PlayerInfo }>({ w: { name: 'White' }, b: { name: 'Black' } });
  /** Which side the local user plays (null = both / spectator). */
  readonly userColor = signal<Color | null>(null);
  readonly orientation = signal<Color>('w');
  readonly clock = signal<ClockState>(NO_CLOCK);
  readonly now = signal(performance.now());
  readonly arrows = signal<BoardArrow[]>([]);
  readonly marks = signal<Square[]>([]);
  /** Game review: the move-class coin floating above the piece that just moved. */
  readonly moveBadge = signal<MoveBadge | null>(null);
  readonly title = signal('');
  readonly lastEvent = signal<{ ply: number; rec: MoveRecord } | null>(null);

  readonly liveSnapshot = computed<ChessSnapshot>(() => {
    void this.version.value;
    return this.engine.getSnapshot();
  });

  readonly snapshot = computed<ChessSnapshot>(() => {
    void this.version.value;
    const v = this.viewPly.value;
    return v === null ? this.engine.getSnapshot() : this.engine.snapshotAt(v);
  });

  /** The live board with the queued premoves already played: what the user sees and moves from. */
  readonly premoveBoard = computed<BoardPiece[]>(() => {
    const pieces = this.liveSnapshot.value.pieces;
    const queue = this.premoves.value;
    return queue.length ? applyPremoves(pieces, queue) : pieces;
  });

  readonly isLive = computed(() => this.viewPly.value === null || this.viewPly.value >= this.liveSnapshot.value.ply);

  /** Displayed clock values (ms) including the running side's elapsed time. */
  readonly clockDisplay = computed(() => {
    const c = this.clock.value;
    const now = this.now.value;
    if (!c.enabled) return { w: 0, b: 0 };
    const out = { w: c.w, b: c.b };
    if (c.running && !this.result.value) out[c.running] = Math.max(0, out[c.running] - (now - c.since));
    return out;
  });

  private tickHandle = 0;
  private lowTimeWarned = { w: false, b: false };
  private disposeEffect: (() => void) | null = null;

  attachScene(scene: ChessScene): void {
    this.scene = scene;
    this.disposeEffect?.();
    this.disposeEffect = effect(() => this.syncScene());
  }

  // ------------------------------------------------------------------ session lifecycle

  /** Starts a fresh session. Detaches the previous driver. */
  start(opts: {
    driver: GameDriver;
    fen?: string;
    uciMoves?: string[];
    players?: { w: PlayerInfo; b: PlayerInfo };
    userColor?: Color | null;
    clock?: { initialMs: number; incrementMs: number } | null;
    title?: string;
    orientation?: Color;
  }): void {
    this.driver?.detach?.();
    this.driver = opts.driver;
    if (opts.uciMoves?.length) this.engine.loadMoves(opts.fen ?? this.engine.startFen, opts.uciMoves);
    else this.engine.loadFen(opts.fen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    batch(() => {
      this.kind.value = opts.driver.kind;
      this.viewPly.value = null;
      this.selected.value = null;
      this.pendingPromotion.value = null;
      this.pendingConfirm.value = null;
      this.premoves.value = [];
      this.result.value = null;
      this.arrows.value = [];
      this.marks.value = [];
      this.moveBadge.value = null;
      this.players.value = opts.players ?? { w: { name: 'White' }, b: { name: 'Black' } };
      this.userColor.value = opts.userColor === undefined ? null : opts.userColor;
      this.title.value = opts.title ?? '';
      this.lastEvent.value = null;
      this.clock.value = opts.clock
        ? {
            enabled: true,
            w: opts.clock.initialMs,
            b: opts.clock.initialMs,
            incrementMs: opts.clock.incrementMs,
            running: null,
            since: performance.now(),
          }
        : NO_CLOCK;
      this.lowTimeWarned = { w: false, b: false };
      const orient = opts.orientation ?? opts.userColor ?? 'w';
      this.orientation.value = orient;
      this.version.value++;
    });
    this.scene?.clearUserAnnotations();
    this.scene?.setOrientation(this.orientation.value);
    this.startTicking();
  }

  stop(): void {
    this.driver?.detach?.();
    this.driver = null;
    window.clearInterval(this.tickHandle);
  }

  private startTicking(): void {
    window.clearInterval(this.tickHandle);
    this.tickHandle = window.setInterval(() => {
      const c = this.clock.value;
      if (!c.enabled || !c.running || this.result.value) return;
      this.now.value = performance.now();
      const shown = this.clockDisplay.value;
      const side = c.running;
      if (shown[side] < 10_000 && !this.lowTimeWarned[side] && side === this.userColor.value) {
        this.lowTimeWarned[side] = true;
        playSound('lowtime');
      }
      if (shown[side] <= 0 && !this.driver?.ownsClock) {
        const other: Color = side === 'w' ? 'b' : 'w';
        const winner = hasMatingMaterial(this.engine.getFen(), other) ? other : null;
        this.finish({ winner, reason: winner ? 'timeout' : 'timeout-insufficient' });
      }
    }, 100);
  }

  // ------------------------------------------------------------------ scene sync

  private syncScene(): void {
    const scene = this.scene;
    if (!scene) return;
    const snap = this.snapshot.value;
    const sel = this.selected.value;
    const live = this.isLive.value;
    let legalTargets: Square[] = [];
    let captureTargets: Square[] = [];
    const queued = this.premoves.value;
    const board = this.premoveBoard.value;
    if (sel) {
      const liveSnap = this.liveSnapshot.value;
      const piece = board.find((p) => p.square === sel);
      if (piece && piece.color === liveSnap.turn && live && !queued.length) {
        for (const m of this.engine.getLegalMovesFrom(sel)) {
          if (m.captured) captureTargets.push(m.to);
          else legalTargets.push(m.to);
        }
      } else if (piece) {
        // Premove targets (no capture distinction).
        legalTargets = this.premoveTargetsFrom(sel);
        captureTargets = [];
      }
    }
    // Lessons and puzzles start from composed positions: only show pieces captured on the board.
    const k = this.kind.value;
    let sceneSnap =
      k === 'lesson' || k === 'puzzle'
        ? {
            ...snap,
            capturedByWhite: snap.history.filter((h) => h.color === 'w' && h.captured).map((h) => h.captured!),
            capturedByBlack: snap.history.filter((h) => h.color === 'b' && h.captured).map((h) => h.captured!),
          }
        : snap;
    // Queued premoves show on the board as if already played (chess.com style).
    if (live && queued.length) sceneSnap = { ...sceneSnap, pieces: board };
    scene.syncBoard(sceneSnap, {
      selected: live ? sel : null,
      legalTargets: live ? legalTargets : [],
      captureTargets: live ? captureTargets : [],
      premoves: queued,
      arrows: this.arrows.value,
      marks: this.marks.value,
    });
    scene.setMoveBadge(this.moveBadge.value);
  }

  // ------------------------------------------------------------------ interaction

  private canUserMoveNow(color: Color): boolean {
    if (this.result.value || !this.driver) return false;
    if (!this.isLive.value && !this.driver.allowNavigation) return false;
    return this.driver.canMove(color);
  }

  private premoveTargetsFrom(square: Square): Square[] {
    const board = this.premoveBoard.value;
    const castling = this.liveSnapshot.value.fen.split(' ')[2] ?? '';
    return premoveTargets(board, square, premoveCastling(castling, board, this.premoves.value));
  }

  /** Drops every queued premove (empty-square click, right click, Escape). */
  cancelPremoves = (): void => {
    if (!this.premoves.value.length) return;
    this.premoves.value = [];
    playSound('premove');
  };

  private canUserPremove(color: Color): boolean {
    if (this.result.value || !this.driver?.canPremove || !settings.value.premoves) return false;
    return this.isLive.value && this.driver.canPremove(color);
  }

  /** Scene callback: may this piece be picked up? */
  canDragPiece = (_sq: Square, color: Color): boolean => {
    if (this.pendingPromotion.value) return false;
    const turn = this.liveSnapshot.value.turn;
    if (color === turn) return this.canUserMoveNow(color) && this.isLiveOrBranchable();
    return this.canUserPremove(color);
  };

  private isLiveOrBranchable(): boolean {
    return this.isLive.value || Boolean(this.driver?.allowNavigation);
  }

  onDragStart = (sq: Square): boolean => {
    const piece = this.premoveBoard.value.find((p) => p.square === sq);
    if (!piece) return false;
    this.selected.value = sq;
    return true;
  };

  onDrop = (from: Square, to: Square): boolean => {
    return this.tryUserMove(from, to);
  };

  onSquareClick = (square: Square): void => {
    if (this.pendingPromotion.value) return;
    // In analysis-like modes, clicking while viewing history branches from there.
    const pieces = this.isLive.value ? this.premoveBoard.value : this.snapshot.value.pieces;
    const sel = this.selected.value;
    if (sel) {
      if (sel === square) {
        this.selected.value = null;
        return;
      }
      if (this.tryUserMove(sel, square)) return;
    }
    const piece = pieces.find((p) => p.square === square);
    if (piece && this.canDragPiece(square, piece.color)) {
      this.selected.value = square;
    } else {
      this.selected.value = null;
      this.cancelPremoves();
    }
  };

  /** Validates and performs (or queues) a user move. Returns true if accepted. */
  tryUserMove(from: Square, to: Square, promotion?: PieceSymbol): boolean {
    const live = this.liveSnapshot.value;
    const piece = (this.isLive.value ? this.premoveBoard.value : this.snapshot.value.pieces).find((p) => p.square === from);
    if (!piece) return false;

    // Branching from a past position (analysis): truncate first.
    if (!this.isLive.value && this.driver?.allowNavigation) {
      const ply = this.viewPly.value ?? live.ply;
      const probe = new ChessMatchEngine(this.engine.fenAt(ply));
      if (!probe.isLegal(from, to)) return false;
      this.engine.truncate(ply);
      this.viewPly.value = null;
      this.version.value++;
    }

    const turn = this.engine.turn;
    if (piece.color !== turn) {
      if (!this.canUserPremove(piece.color)) return false;
      if (this.premoves.value.length >= MAX_PREMOVES) return false;
      if (!this.premoveTargetsFrom(from).includes(to)) return false;
      this.premoves.value = [...this.premoves.value, { from, to, promotion: settings.value.autoQueen ? 'q' : promotion }];
      this.selected.value = null;
      playSound('premove');
      return true;
    }
    if (!this.canUserMoveNow(turn)) return false;
    if (!this.engine.isLegal(from, to)) {
      playSound('illegal');
      this.selected.value = null;
      return false;
    }
    if (this.engine.needsPromotion(from, to) && !promotion) {
      if (settings.value.autoQueen) promotion = 'q';
      else {
        this.pendingPromotion.value = { from, to };
        return true;
      }
    }
    if (settings.value.confirmMoves && this.driver?.kind === 'online' && !this.pendingConfirm.value) {
      this.pendingConfirm.value = { from, to, promotion };
      return true;
    }
    return this.commitUserMove(from, to, promotion);
  }

  confirmPending(ok: boolean): void {
    const p = this.pendingConfirm.value;
    this.pendingConfirm.value = null;
    if (ok && p) this.commitUserMove(p.from, p.to, p.promotion);
    else this.version.value++;
  }

  choosePromotion(piece: PieceSymbol | null): void {
    const p = this.pendingPromotion.value;
    this.pendingPromotion.value = null;
    if (!p) return;
    if (!piece) {
      this.selected.value = null;
      this.version.value++; // snap the dragged piece back
      return;
    }
    if (settings.value.confirmMoves && this.driver?.kind === 'online') {
      this.pendingConfirm.value = { from: p.from, to: p.to, promotion: piece };
      return;
    }
    this.commitUserMove(p.from, p.to, piece);
  }

  private commitUserMove(from: Square, to: Square, promotion?: PieceSymbol): boolean {
    const rec = this.applyMove(from, to, promotion);
    if (!rec) return false;
    const ok = this.driver?.onUserMove?.(rec);
    if (ok === false) {
      this.engine.undoLastMove();
      this.version.value++;
      return false;
    }
    return true;
  }

  /** Applies a move to the game (user, bot, or remote). Handles clocks, sounds and rule endings. */
  applyMove(from: Square, to: Square, promotion?: PieceSymbol, opts: { clocks?: { w: number; b: number }; silent?: boolean } = {}): MoveRecord | null {
    const mover = this.engine.turn;
    const rec = this.engine.makeMove(from, to, promotion ?? 'q');
    if (!rec) return null;
    batch(() => {
      this.selected.value = null;
      this.viewPly.value = null;
      this.lastEvent.value = { ply: rec.ply, rec };
      const c = this.clock.value;
      if (c.enabled) {
        const now = performance.now();
        const next = { ...c };
        if (opts.clocks) {
          next.w = opts.clocks.w;
          next.b = opts.clocks.b;
        } else if (c.running === mover) {
          next[mover] = Math.max(0, c[mover] - (now - c.since)) + c.incrementMs;
        }
        // Clocks start once both sides have moved (chess.com convention) unless server-driven.
        next.running = rec.ply >= 2 || opts.clocks ? (mover === 'w' ? 'b' : 'w') : null;
        next.since = now;
        this.clock.value = next;
        this.now.value = now;
      }
      this.version.value++;
    });
    if (!opts.silent) this.moveFeedback(rec);
    const end = this.engine.ruleResult();
    if (end && !this.driver?.ownsClock) this.finish(end);
    else if (end && this.driver?.ownsClock) {
      // Online: server confirms; the driver reports it. Still stop the clock display.
      this.clock.value = { ...this.clock.value, running: null };
    }
    return rec;
  }

  applyUci(uci: string, opts?: { clocks?: { w: number; b: number }; silent?: boolean }): MoveRecord | null {
    const m = parseUci(uci);
    const rec = this.applyMove(m.from, m.to, m.promotion, opts);
    if (rec) this.tryPremove();
    return rec;
  }

  private tryPremove(): void {
    if (!this.premoves.value.length || this.result.value) return;
    // After the caller has finished (a bot driver clears its "thinking" flag right after applyUci).
    queueMicrotask(() => this.playNextPremove());
  }

  /** Plays the first queued premove if it is now legal; an illegal one cancels the whole queue. */
  private playNextPremove(): void {
    const [pm, ...rest] = this.premoves.value;
    if (!pm || this.result.value) return;
    const turn = this.engine.turn;
    if (turn !== this.userColor.value || !this.driver?.canMove(turn)) return;
    if (!this.engine.isLegal(pm.from, pm.to)) {
      this.cancelPremoves();
      return;
    }
    this.premoves.value = rest;
    const promotion = this.engine.needsPromotion(pm.from, pm.to) ? (pm.promotion ?? 'q') : undefined;
    if (!this.commitUserMove(pm.from, pm.to, promotion)) this.premoves.value = [];
  }

  private moveFeedback(rec: MoveRecord): void {
    if (rec.isCheck) playSound('check');
    else if (rec.promotion) playSound('promote');
    else if (rec.captured) playSound('capture');
    else if (rec.isCastle) playSound('castle');
    else playSound('move');
    if (rec.captured || rec.isCheck) haptic(18);
  }

  finish(result: GameResult): void {
    if (this.result.value) return;
    batch(() => {
      this.result.value = result;
      this.premoves.value = [];
      this.selected.value = null;
      const c = this.clock.value;
      if (c.enabled && c.running) {
        const now = performance.now();
        this.clock.value = { ...c, [c.running]: Math.max(0, c[c.running] - (now - c.since)), running: null, since: now };
      }
    });
    playSound('end');
    this.driver?.onGameOver?.(result);
  }

  /** Server-authoritative clock update (online). */
  setClocks(w: number, b: number, running: Color | null): void {
    this.clock.value = { ...this.clock.value, enabled: true, w, b, running, since: performance.now() };
    this.now.value = performance.now();
  }

  undo(n = 1): void {
    for (let i = 0; i < n; i++) this.engine.undoLastMove();
    batch(() => {
      this.result.value = null;
      this.selected.value = null;
      this.premoves.value = [];
      this.viewPly.value = null;
      this.version.value++;
    });
  }

  // ------------------------------------------------------------------ navigation

  navigate(target: 'start' | 'prev' | 'next' | 'end' | number): void {
    const max = this.engine.ply;
    const cur = this.viewPly.value ?? max;
    let next: number;
    if (target === 'start') next = 0;
    else if (target === 'end') next = max;
    else if (target === 'prev') next = Math.max(0, cur - 1);
    else if (target === 'next') next = Math.min(max, cur + 1);
    else next = Math.max(0, Math.min(max, target));
    if (next === cur) return;
    batch(() => {
      this.viewPly.value = next >= max ? null : next;
      this.selected.value = null;
    });
    const rec = next > 0 ? this.engine.getHistory()[next - 1] : null;
    if (rec && next === cur + 1) this.moveFeedback(rec);
    this.driver?.onNavigate?.(next);
  }

  currentPly(): number {
    return this.viewPly.value ?? this.engine.ply;
  }

  flip(): void {
    this.orientation.value = this.orientation.value === 'w' ? 'b' : 'w';
    this.scene?.setOrientation(this.orientation.value);
  }

  setOrientation(c: Color): void {
    this.orientation.value = c;
    this.scene?.setOrientation(c);
  }

  pgn(extraHeaders: Record<string, string> = {}): string {
    const p = this.players.value;
    const r = this.result.value;
    const res = r ? (r.winner === 'w' ? '1-0' : r.winner === 'b' ? '0-1' : '1/2-1/2') : '*';
    return this.engine.pgn({
      Event: this.title.value || 'Kilnmate game',
      Site: location.origin,
      Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
      White: p.w.name,
      Black: p.b.name,
      Result: res,
      ...(p.w.rating ? { WhiteElo: String(p.w.rating) } : {}),
      ...(p.b.rating ? { BlackElo: String(p.b.rating) } : {}),
      ...extraHeaders,
    });
  }
}

export const game = new GameController();

/** True while a bot, local or online game is unfinished (kept alive across pages). */
export function gameInProgress(): boolean {
  const k = game.kind.value;
  void game.version.value;
  return (k === 'bot' || k === 'local' || k === 'online') && !game.result.value && game.engine.ply > 0 && !game.driver?.idle;
}

/** Shows a quiet board behind a page, unless a game is still in progress. */
export function showIdleBoard(kind: SessionKind = 'spectate'): void {
  if (gameInProgress()) return;
  game.start({ driver: idleDriver(kind) });
}

import type { Color } from 'chess.js';
import { game, type GameDriver } from './GameController';
import { botById, botThinkDelay, chooseBotMove, type BotProfile } from '../engine/bots';
import { newGameId, saveLocalGame } from './archive';
import { playSound } from '../audio/sound';
import type { GameResult } from '../chess/engine';

function archiveCurrent(kind: 'local' | 'bot', result: GameResult, userColor: Color | null, tc?: string): string {
  const id = newGameId();
  saveLocalGame({
    id,
    kind,
    date: new Date().toISOString(),
    startFen: game.engine.startFen,
    moves: game.engine.getUciMoves(),
    players: game.players.value,
    result,
    userColor,
    tc,
  });
  return id;
}

export const lastArchivedId = { value: '' };

/** Pass-and-play: both colours on one device. */
export function localDriver(tc?: string): GameDriver {
  return {
    kind: 'local',
    canMove: () => true,
    onGameOver: (r) => {
      if (game.engine.ply > 1) lastArchivedId.value = archiveCurrent('local', r, null, tc);
    },
  };
}

/** Play against a Stockfish-backed bot personality. */
export function botDriver(bot: BotProfile, userColor: Color, tc?: string): GameDriver & { hint(): void; takeback(): void } {
  let alive = true;
  let thinking = false;

  const botColor: Color = userColor === 'w' ? 'b' : 'w';
  const setStatus = (status?: string) => {
    const p = game.players.value;
    game.players.value = { ...p, [botColor]: { ...p[botColor], status } };
  };

  const maybeReply = async () => {
    if (!alive || thinking || game.result.value) return;
    if (game.engine.turn !== botColor) return;
    thinking = true;
    setStatus('thinking…');
    const plyAtStart = game.engine.ply;
    const sans = game.engine.getHistory().map((h) => h.san);
    const started = performance.now();
    try {
      const uci = await chooseBotMove(bot, game.engine.getFen(), sans);
      const wait = botThinkDelay(bot, plyAtStart) - (performance.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      // Abort if the game moved on (takeback / new game) while thinking.
      if (!alive || game.engine.ply !== plyAtStart || game.result.value) return;
      if (uci) game.applyUci(uci);
    } finally {
      thinking = false;
      if (alive) setStatus(undefined);
    }
  };

  const driver: GameDriver & { hint(): void; takeback(): void } = {
    kind: 'bot',
    canMove: (c) => c === userColor && !thinking,
    canPremove: (c) => c === userColor,
    onUserMove: () => {
      // A hint is only good for the position it was asked in.
      game.arrows.value = [];
      void maybeReply();
    },
    onGameOver: (r) => {
      if (game.engine.ply > 1) lastArchivedId.value = archiveCurrent('bot', r, userColor, tc);
    },
    detach: () => {
      alive = false;
    },
    hint: () => {
      const plyAsked = game.engine.ply;
      void import('../review/analyzeGame').then(async ({ evaluatePosition }) => {
        const ev = await evaluatePosition(game.engine.getFen(), 12);
        // The player may have moved while the engine was thinking: a stale arrow would mislead.
        if (!alive || game.engine.ply !== plyAsked || game.result.value) return;
        if (ev.best) {
          game.arrows.value = [{ from: ev.best.slice(0, 2) as never, to: ev.best.slice(2, 4) as never, color: '#8fbf5a', opacity: 0.85 }];
          playSound('notify');
        }
      });
    },
    takeback: () => {
      if (thinking || game.result.value) return;
      const n = game.engine.turn === userColor ? 2 : 1;
      game.undo(Math.min(n, game.engine.ply));
      game.arrows.value = [];
    },
  };
  // If the bot moves first.
  queueMicrotask(() => void maybeReply());
  return driver;
}

export function startBotGame(botId: string, userColor: Color | 'random', tc: { initialMs: number; incrementMs: number } | null, fen?: string): ReturnType<typeof botDriver> {
  const bot = botById(botId);
  const color: Color = userColor === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : userColor;
  const me = { name: 'You' };
  const them = { name: bot.name, rating: bot.rating, isBot: true };
  const driver = botDriver(bot, color, tc ? `${tc.initialMs / 60000}+${tc.incrementMs / 1000}` : undefined);
  game.start({
    driver,
    fen,
    players: color === 'w' ? { w: me, b: them } : { w: them, b: me },
    userColor: color,
    clock: tc,
    title: `vs ${bot.name} (${bot.rating})`,
  });
  playSound('start');
  return driver;
}

/** Free analysis board: both sides movable, branches from any point. */
export function analysisDriver(onNavigate?: (ply: number) => void): GameDriver {
  return {
    kind: 'analysis',
    canMove: () => true,
    allowNavigation: true,
    onNavigate,
  };
}

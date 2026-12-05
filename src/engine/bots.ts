import { Chess } from 'chess.js';
import { getBotEngine, toWhiteCp, type EngineLine } from './stockfish';

export interface BotProfile {
  id: string;
  name: string;
  rating: number;
  /** One-line personality shown on the bot card. */
  blurb: string;
  /** CMS theme the bot "lives" in; selecting the bot switches the atmosphere. */
  themeId: string;
  /** Opening lines (SAN) the bot prefers as White/Black, used for the first few plies. */
  book?: { w?: string[][]; b?: string[][] };
}

export const BOTS: BotProfile[] = [
  { id: 'puddle', name: 'Puddle', rating: 400, blurb: 'Just learned how the knight moves. Mostly.', themeId: 'dawn-horizon' },
  { id: 'drizzle', name: 'Drizzle', rating: 700, blurb: 'Attacks everything it can see, defends nothing.', themeId: 'dawn-horizon' },
  {
    id: 'slate',
    name: 'Slate',
    rating: 1000,
    blurb: 'Solid, patient, occasionally forgets its queen.',
    themeId: 'blue-hour-caustics',
    book: { w: [['e4', 'e5', 'Nf3']], b: [['e4', 'e5'], ['d4', 'd5']] },
  },
  {
    id: 'glaze',
    name: 'Glaze',
    rating: 1300,
    blurb: 'Loves a quiet Italian and a long endgame.',
    themeId: 'kiln-celadon',
    book: { w: [['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']], b: [['e4', 'e5'], ['d4', 'Nf6']] },
  },
  {
    id: 'squall',
    name: 'Squall',
    rating: 1600,
    blurb: 'Sharp gambits. It will sacrifice — will you?',
    themeId: 'storm-squall',
    book: { w: [['e4', 'e5', 'f4']], b: [['e4', 'c5'], ['d4', 'd5', 'c4', 'e5']] },
  },
  { id: 'obsidian', name: 'Obsidian', rating: 1900, blurb: 'Cold, positional, punishes loose pawns.', themeId: 'blue-hour-caustics' },
  { id: 'kiln', name: 'Kiln Master', rating: 2200, blurb: 'Fired at 1300°C. Calculates everything.', themeId: 'kiln-celadon' },
  { id: 'nocturne', name: 'Nocturne', rating: 2600, blurb: 'Plays in the dark and never blinks.', themeId: 'storm-squall' },
  { id: 'monolith', name: 'Monolith', rating: 3000, blurb: 'Full strength. Bring a miracle.', themeId: 'clear-nocturne' },
];

export function botById(id: string | null | undefined): BotProfile {
  return BOTS.find((b) => b.id === id) ?? BOTS[2];
}

/** Legacy Lv.1–3 difficulty mapping onto the roster. */
export function botForLegacyLevel(level: number): BotProfile {
  return level <= 1 ? BOTS[1] : level === 2 ? BOTS[3] : BOTS[5];
}

function pickBookMove(bot: BotProfile, sanHistory: string[], color: 'w' | 'b'): string | null {
  const lines = bot.book?.[color];
  if (!lines) return null;
  const candidates = lines.filter(
    (line) => line.length > sanHistory.length && sanHistory.every((s, i) => line[i] === s),
  );
  if (!candidates.length) return null;
  const line = candidates[Math.floor(Math.random() * candidates.length)];
  return line[sanHistory.length];
}

/**
 * Low-rated bots search a handful of candidate moves shallowly and pick with a rating-scaled
 * softmax (so they blunder in human-like ways). From 1300 up they use Stockfish's UCI_Elo limiter.
 */
export async function chooseBotMove(
  bot: BotProfile,
  fen: string,
  sanHistory: string[],
): Promise<string | null> {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (!legal.length) return null;
  const color = chess.turn();

  const book = pickBookMove(bot, sanHistory, color);
  if (book) {
    const m = legal.find((x) => x.san === book);
    if (m) return `${m.from}${m.to}${m.promotion ?? ''}`;
  }

  const engine = getBotEngine();
  if (bot.rating >= 1320) {
    await engine.setOption('UCI_LimitStrength', bot.rating < 3000);
    await engine.setOption('UCI_Elo', Math.min(3190, bot.rating));
    await engine.setOption('Skill Level', 20);
    const movetime = bot.rating >= 2500 ? 900 : bot.rating >= 1900 ? 600 : 350;
    const res = await engine.search(fen, { movetime, multipv: 1 });
    return res.bestmove;
  }

  // Below 1300 a beginner's play: some moves are plain oversights (any legal move), the rest
  // come from a shallow search over many candidates with a wide, rating-scaled softmax.
  const oversight = Math.min(0.4, Math.max(0, (1150 - bot.rating) / 1900));
  if (Math.random() < oversight) {
    const m = legal[Math.floor(Math.random() * legal.length)];
    return `${m.from}${m.to}${m.promotion ?? ''}`;
  }
  await engine.setOption('UCI_LimitStrength', false);
  const skill = Math.round(Math.max(0, (bot.rating - 500) / 150));
  await engine.setOption('Skill Level', Math.min(20, skill));
  const depth = bot.rating < 600 ? 1 : bot.rating < 900 ? 2 : bot.rating < 1200 ? 4 : 6;
  const width = bot.rating < 600 ? 10 : bot.rating < 900 ? 8 : 6;
  const res = await engine.search(fen, { depth, multipv: Math.min(width, legal.length) });
  const lines = res.lines.filter((l) => l.pv.length);
  if (!lines.length) return res.bestmove;
  return softmaxPick(lines, color, bot.rating);
}

function softmaxPick(lines: EngineLine[], color: 'w' | 'b', rating: number): string {
  // Temperature in centipawns: a 400 bot treats a 300cp gap (a minor piece) as close to equal.
  const temp = Math.max(25, 520 - rating * 0.4);
  const scores = lines.map((l) => {
    const white = toWhiteCp(l, color);
    const own = color === 'w' ? white : -white;
    return Math.max(-3000, Math.min(3000, own));
  });
  const best = Math.max(...scores);
  const weights = scores.map((s) => Math.exp((s - best) / temp));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < lines.length; i++) {
    r -= weights[i];
    if (r <= 0) return lines[i].pv[0];
  }
  return lines[0].pv[0];
}

/** Human-like think time so instant replies don't feel robotic (ms). */
export function botThinkDelay(bot: BotProfile, ply: number): number {
  if (ply < 6) return 250 + Math.random() * 350;
  const base = bot.rating < 1000 ? 500 : bot.rating < 1800 ? 700 : 450;
  return base + Math.random() * 700;
}

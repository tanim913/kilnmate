import type { GameResult } from '../chess/engine';
import type { PlayerInfo, SessionKind } from './GameController';

export interface ArchivedGame {
  id: string;
  kind: SessionKind;
  date: string;
  startFen: string;
  moves: string[];
  players: { w: PlayerInfo; b: PlayerInfo };
  result: GameResult | null;
  userColor: 'w' | 'b' | null;
  tc?: string;
  /** Present for online games stored in Supabase. */
  remoteId?: string;
}

const KEY = 'kilnmate.archive.v1';
const MAX = 120;

export function listLocalGames(): ArchivedGame[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]') as ArchivedGame[];
  } catch {
    return [];
  }
}

export function saveLocalGame(g: ArchivedGame): void {
  const all = listLocalGames().filter((x) => x.id !== g.id);
  all.unshift(g);
  try {
    localStorage.setItem(KEY, JSON.stringify(all.slice(0, MAX)));
  } catch {
    /* quota */
  }
}

export function getLocalGame(id: string): ArchivedGame | null {
  return listLocalGames().find((g) => g.id === id) ?? null;
}

export function newGameId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

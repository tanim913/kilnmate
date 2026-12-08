import { effect, signal } from '@preact/signals';
import type { CameraPose, QualityTier } from '../webgl/ChessScene';
import type { PieceStyle } from '../webgl/pieceGeometry';

export interface Settings {
  themeId: string;
  shaderId: string;
  quality: QualityTier;
  /** Piece glaze pair: 'atmosphere' or a PIECE_SETS id. */
  pieceSet: string;
  pieceStyle: PieceStyle;
  sound: boolean;
  volume: number;
  showLegal: boolean;
  showCoords: boolean;
  autoQueen: boolean;
  premoves: boolean;
  confirmMoves: boolean;
  animationSpeed: number;
  cameraPreset: 'player' | 'studio' | 'top' | 'low' | 'flat';
  cameraLocked: boolean;
  /** Which round of default-view changes this copy has been through (see migrateSettings). */
  viewDefaults: number;
  /** The view saved when the camera was locked; null means the chosen preset. */
  cameraPose: CameraPose | null;
  /** Auto-turn the camera to your side in online and bot games. */
  autoOrient: boolean;
  haptics: boolean;
  showEvalBar: boolean;
  perfOverlay: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  themeId: 'blue-hour-caustics',
  shaderId: 'rain-caustics',
  quality: 'auto',
  pieceSet: 'atmosphere',
  pieceStyle: 'classic',
  sound: true,
  volume: 0.7,
  showLegal: true,
  showCoords: true,
  autoQueen: false,
  premoves: true,
  confirmMoves: false,
  animationSpeed: 1,
  cameraPreset: 'player',
  cameraLocked: true,
  viewDefaults: 2,
  cameraPose: null,
  autoOrient: true,
  haptics: true,
  showEvalBar: true,
  perfOverlay: false,
};

const KEY = 'kilnmate.settings.v1';

/** Upgrades settings saved by an older build (this device's or the profile's copy). */
export function migrateSettings(saved: Partial<Settings>): Partial<Settings> {
  // v2 (Dec 2026): everyone starts once on the locked Player view; they can unlock after.
  if ((saved.viewDefaults ?? 1) < 2) {
    return { ...saved, cameraLocked: true, cameraPose: null, cameraPreset: 'player', viewDefaults: 2 };
  }
  return saved;
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = migrateSettings(JSON.parse(raw) as Partial<Settings>);
      localStorage.setItem(KEY, JSON.stringify(saved));
      return { ...DEFAULT_SETTINGS, ...saved };
    }
  } catch {
    /* corrupted storage */
  }
  return { ...DEFAULT_SETTINGS };
}

export const settings = signal<Settings>(load());

effect(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings.value));
  } catch {
    /* quota / private mode */
  }
});

export function updateSettings(patch: Partial<Settings>): void {
  settings.value = { ...settings.value, ...patch };
}

/** Listeners for remote sync (profiles.settings) — set by the auth layer. */
export const settingsSyncHook: { push?: (s: Settings) => void } = {};

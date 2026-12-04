import { effect, signal } from '@preact/signals';
import type { CameraPose, QualityTier } from '../webgl/ChessScene';

export interface Settings {
  themeId: string;
  shaderId: string;
  quality: QualityTier;
  sound: boolean;
  volume: number;
  showLegal: boolean;
  showCoords: boolean;
  autoQueen: boolean;
  premoves: boolean;
  confirmMoves: boolean;
  animationSpeed: number;
  cameraPreset: 'studio' | 'top' | 'low' | 'flat';
  cameraLocked: boolean;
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
  sound: true,
  volume: 0.7,
  showLegal: true,
  showCoords: true,
  autoQueen: false,
  premoves: true,
  confirmMoves: false,
  animationSpeed: 1,
  cameraPreset: 'studio',
  cameraLocked: false,
  cameraPose: null,
  autoOrient: true,
  haptics: true,
  showEvalBar: true,
  perfOverlay: false,
};

const KEY = 'kilnmate.settings.v1';

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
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

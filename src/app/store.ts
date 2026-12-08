import { computed, effect, signal } from '@preact/signals';
import type { CmsBundle, ShaderPresetEntry, ThemeEntry } from '../cms/types';
import type { ChessScene } from '../webgl/ChessScene';
import { settings, updateSettings } from './settings';
import { PIECE_SETS, pieceColors } from './pieceSets';

/** Only these settings repaint or re-sculpt the pieces (computed, so other settings don't). */
const pieceSetId = computed(() => settings.value.pieceSet);
const pieceStyle = computed(() => settings.value.pieceStyle);

export const bundle = signal<CmsBundle | null>(null);
export const sceneRef: { current: ChessScene | null } = { current: null };

export const activeTheme = computed<ThemeEntry | null>(() => {
  const b = bundle.value;
  if (!b) return null;
  return b.themes.find((t) => t.id === settings.value.themeId) ?? b.themes[0];
});

export const activeShader = computed<ShaderPresetEntry | null>(() => {
  const b = bundle.value;
  if (!b) return null;
  return b.shaderPresets.find((s) => s.id === settings.value.shaderId) ?? b.shaderPresets[0];
});

/** Temporary atmosphere override (bot personalities, scenarios) that does not touch saved settings. */
export const themeOverride = signal<string | null>(null);

export const effectiveTheme = computed<ThemeEntry | null>(() => {
  const b = bundle.value;
  const o = themeOverride.value;
  if (b && o) return b.themes.find((t) => t.id === o) ?? activeTheme.value;
  return activeTheme.value;
});

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
  action?: { label: string; run: () => void };
}

export const toasts = signal<Toast[]>([]);
let toastId = 0;

export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action'], ms = 4200): void {
  const t: Toast = { id: ++toastId, text, kind, action };
  toasts.value = [...toasts.value, t].slice(-4);
  window.setTimeout(() => {
    toasts.value = toasts.value.filter((x) => x.id !== t.id);
  }, ms);
}

export const cmsOpen = signal(false);

/** Stage insets in px occupied by docked UI; views set these, the scene recentres the board. */
export const stageInsets = signal({ left: 0, right: 0, top: 0, bottom: 0 });

/** Whether the current view covers most of the stage (scene renders at reduced rate). */
export const stageBackground = signal(false);
/** A long engine job (game review) runs: draw the stage at the background rate so the engine gets the CPU. */
export const stageBusy = signal(false);
/** A full-screen sheet covers the stage on phones: stop drawing it. */
export const stagePaused = signal(false);

/** Wire store → scene once the scene exists. */
export function bindSceneEffects(scene: ChessScene): void {
  sceneRef.current = scene;
  effect(() => {
    const t = effectiveTheme.value;
    if (!t) return;
    const set = PIECE_SETS.find((p) => p.id === pieceSetId.value) ?? null;
    const glaze = pieceColors(set, t);
    scene.applyTheme({ ...t, whitePiece: glaze.white, blackPiece: glaze.black });
    const root = document.documentElement;
    root.style.setProperty('--bg-ground', t.tableBase);
    root.style.setProperty('--accent', t.accentColor);
    root.dataset.world = t.shaderMode;
  });
  effect(() => {
    const t = effectiveTheme.value;
    const b = bundle.value;
    if (!t || !b) return;
    // Pair Kiln theme with the Kiln shimmer shader and rain themes with the saved rain preset.
    const saved = activeShader.value;
    const shader =
      t.shaderMode === 'kiln'
        ? b.shaderPresets.find((s) => s.id === 'kiln-shimmer') ?? saved
        : saved?.id === 'kiln-shimmer'
          ? b.shaderPresets.find((s) => s.id === 'rain-caustics') ?? saved
          : saved;
    if (shader) scene.applyShaderPreset(shader);
  });
  effect(() => {
    const s = settings.value;
    scene.setQuality(s.quality);
  });
  effect(() => {
    scene.setPieceStyle(pieceStyle.value === 'faceted' || pieceStyle.value === 'modern' ? pieceStyle.value : 'classic');
  });
  effect(() => {
    const s = settings.value;
    scene.setShowLegalMoves(s.showLegal);
    scene.setShowCoordinates(s.showCoords);
    scene.setAnimationSpeed(s.animationSpeed);
  });
  effect(() => {
    const s = settings.value;
    if (scene.getCameraPreset() !== s.cameraPreset) scene.setCameraPreset(s.cameraPreset);
    // No saved view: the lock holds the chosen preset.
    scene.setCameraLocked(s.cameraLocked, s.cameraPose);
    if (!s.cameraLocked && s.cameraPose) queueMicrotask(() => updateSettings({ cameraPose: null }));
  });
  effect(() => {
    scene.setStageInsets(stageInsets.value);
  });
  effect(() => {
    scene.setRenderMode(stagePaused.value ? 'paused' : stageBackground.value || stageBusy.value ? 'background' : 'full');
  });
}

/** Centre slot of the bottom rail (opening name, hints, status) set by the active view. */
export const railContent = signal<import('preact').ComponentChild>(null);

/** Short lore line shown when a piece is inspected (from the CMS pieceLore collection). */
export const loreWhisper = signal<{ title: string; text: string } | null>(null);
let loreTimer = 0;
export function showLore(pieceType: string, colorName: string): void {
  const entry = bundle.value?.pieceLore.find((l) => l.id === pieceType);
  if (!entry) return;
  loreWhisper.value = { title: `${colorName} ${entry.title}`, text: entry.tacticalNote };
  window.clearTimeout(loreTimer);
  loreTimer = window.setTimeout(() => (loreWhisper.value = null), 3600);
}

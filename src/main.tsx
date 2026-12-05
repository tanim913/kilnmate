import './styles/app.css';
import './styles/platform.css';
import { render } from 'preact';
import { App } from './app/App';
import { cmsClient } from './cms/client';
import { bundle, bindSceneEffects, effectiveTheme, activeShader, showLore } from './app/store';
import { settings } from './app/settings';
import { game } from './game/GameController';
import { initAuth, session } from './net/auth';
import { startPresenceLoops, ensureUserChannel } from './net/lobby';
import { syncLessonProgress } from './learn/lessons';
import { effect } from '@preact/signals';

const COLOR_NAME = { w: 'White', b: 'Black' } as const;

async function boot(): Promise<void> {
  const mount = document.getElementById('webgl-mount')!;
  const root = document.getElementById('ui-root')!;

  bundle.value = await cmsClient.loadBundle();
  initAuth();
  render(<App />, root);
  void cmsClient.loadRemoteOverrides().then((b) => b && (bundle.value = b));

  // Three.js is the heaviest chunk: load it after the shell has painted.
  const { ChessScene } = await import('./webgl/ChessScene');
  const theme = effectiveTheme.value!;
  const shader = activeShader.value!;
  const scene = new ChessScene(
    mount,
    theme,
    shader,
    {
      onSquareClick: (sq) => game.onSquareClick(sq),
      onPieceInspect: (type, color) => showLore(type, COLOR_NAME[color]),
      canDragPiece: (sq, color) => game.canDragPiece(sq, color),
      onPieceDragStart: (sq) => game.onDragStart(sq),
      onPieceDropMove: (from, to) => game.onDrop(from, to),
      onRightClick: () => game.cancelPremoves(),
      onAnnotate: (arrows, marks) => {
        void arrows;
        void marks;
      },
    },
    { quality: settings.value.quality },
  );
  bindSceneEffects(scene);
  if (import.meta.env.DEV) (window as unknown as { __kilnmate: unknown }).__kilnmate = { game, scene };
  game.attachScene(scene);
  document.documentElement.dataset.stage = 'ready';

  effect(() => {
    if (session.value) {
      ensureUserChannel();
      void syncLessonProgress();
    }
  });
  startPresenceLoops();
}

void boot();

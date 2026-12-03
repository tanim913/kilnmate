import './styles/app.css';
import { createElement, RotateCcw, Undo2, X } from 'lucide';
import type { Color, PieceSymbol, Square } from 'chess.js';
import { ChessMatchEngine, type AiDifficulty, type GameMode } from './chess/engine';
import { chooseAiMove } from './chess/ai';
import { KilnCmsClient } from './cms/client';
import type { CmsBundle, ScenarioEntry, ShaderPresetEntry, ThemeEntry } from './cms/types';
import { ChessScene, type CameraViewPreset } from './webgl/ChessScene';
import { RiveModeWidget } from './motion/RiveModeWidget';
import { LottieMotionLayer } from './motion/LottieEffects';
import { CmsStudioDrawer } from './ui/CmsDrawer';
import { createDeadPieceSvg, sortCapturedPieces, sumMaterial } from './ui/pieceIcons';

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'Pawn',
  r: 'Rook',
  n: 'Knight',
  b: 'Bishop',
  q: 'Queen',
  k: 'King',
};

function mountIcon(target: HTMLElement, iconNode: Parameters<typeof createElement>[0]): void {
  target.innerHTML = '';
  const svg = createElement(iconNode, { width: 15, height: 15, 'stroke-width': 1.8 });
  target.appendChild(svg);
}

async function bootstrap(): Promise<void> {
  const cmsClient = new KilnCmsClient();
  const bundle: CmsBundle = await cmsClient.loadBundle();

  let activeTheme: ThemeEntry =
    bundle.themes.find((t) => t.id === 'blue-hour-caustics') ?? bundle.themes[0];
  let activeShader: ShaderPresetEntry =
    bundle.shaderPresets.find((s) => s.id === 'rain-caustics') ?? bundle.shaderPresets[0];
  const params = new URLSearchParams(window.location.search);
  const requestedScenario = params.get('scenario');
  let activeScenario: ScenarioEntry =
    (requestedScenario && bundle.scenarios.find((sc) => sc.id === requestedScenario)) ||
    bundle.scenarios.find((sc) => sc.id === 'standard-opening') ||
    bundle.scenarios[0];

  const engine = new ChessMatchEngine(activeScenario.fen);
  let gameMode: GameMode = 'ai';
  let aiDifficulty: AiDifficulty = 2;
  let aiThinking = false;
  let selectedSquare: Square | null = null;
  let pendingPromotion: { from: Square; to: Square } | null = null;

  // DOM References
  const webglMount = document.getElementById('webgl-mount')!;
  const atmosphereLabel = document.getElementById('atmosphere-label')!;
  const turnStatusPill = document.getElementById('turn-status-pill')!;
  const turnSwatch = document.getElementById('turn-swatch')!;
  const turnLabel = document.getElementById('turn-label')!;
  const capturedByWhiteEl = document.getElementById('captured-by-white')!;
  const capturedByBlackEl = document.getElementById('captured-by-black')!;
  const notationStrip = document.getElementById('notation-strip')!;
  const themeQuickBar = document.getElementById('theme-quick-bar')!;
  const loreWhisper = document.getElementById('lore-whisper')!;
  const lorePieceName = document.getElementById('lore-piece-name')!;
  const lorePieceText = document.getElementById('lore-piece-text')!;

  const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
  const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
  const btnModeAi = document.getElementById('btn-mode-ai') as HTMLButtonElement;
  const btnModeLocal = document.getElementById('btn-mode-local') as HTMLButtonElement;
  const btnDifficulty = document.getElementById('btn-difficulty') as HTMLButtonElement;
  const btnOpenCms = document.getElementById('btn-open-cms') as HTMLButtonElement;
  const btnCloseCms = document.getElementById('btn-close-cms') as HTMLButtonElement;
  const cmsDrawerEl = document.getElementById('cms-drawer')!;
  const cmsDrawerBody = document.getElementById('cms-drawer-body')!;
  const cmsApiStatus = document.getElementById('cms-api-status')!;
  const cmsTabs = document.querySelectorAll<HTMLButtonElement>('.cms-tab');

  const promotionOverlay = document.getElementById('promotion-overlay')!;
  const promotionChoices = document.getElementById('promotion-choices')!;

  mountIcon(btnUndo, Undo2);
  mountIcon(btnReset, RotateCcw);
  mountIcon(btnCloseCms, X);

  // Lottie motion layer
  const lottieLayer = new LottieMotionLayer(
    document.getElementById('lottie-beacon')!,
    document.getElementById('lottie-burst')!,
  );

  // Rive State Machine widget
  const riveCanvas = document.getElementById('rive-mode-canvas') as HTMLCanvasElement;
  const riveWidget = new RiveModeWidget({
    canvas: riveCanvas,
    onInteractiveToggle: (isOn) => {
      setGameMode(isOn ? 'local' : 'ai');
    },
  });

  // Apply CSS custom properties from active theme
  const syncCssTheme = (theme: ThemeEntry): void => {
    const root = document.documentElement;
    root.style.setProperty('--bg-ground', theme.tableBase);
    root.style.setProperty('--accent', theme.accentColor);
    atmosphereLabel.textContent = theme.timeLabel;
  };

  syncCssTheme(activeTheme);

  // Initialize Three.js WebGL stage
  const scene = new ChessScene(webglMount, activeTheme, activeShader, {
    onSquareClick: (sq) => handleSquareInteraction(sq),
    onPieceInspect: (type, color, sq) => showPieceLore(type, color, sq),
    canDragPiece: (_sq, color) => {
      if (aiThinking || pendingPromotion) return false;
      const snap = engine.getSnapshot();
      if (snap.isGameOver) return false;
      if (gameMode === 'ai' && snap.turn === 'b') return false;
      return color === snap.turn;
    },
    onPieceDragStart: (sq) => {
      if (aiThinking || pendingPromotion) return false;
      const snap = engine.getSnapshot();
      const piece = snap.pieces.find((p) => p.square === sq);
      if (!piece || piece.color !== snap.turn) return false;
      selectedSquare = sq;
      syncUi();
      return true;
    },
    onPieceDropMove: (from, to) => {
      if (aiThinking || pendingPromotion) return false;
      const snap = engine.getSnapshot();
      if (snap.isGameOver) return false;
      if (gameMode === 'ai' && snap.turn === 'b') return false;
      const legal = engine.getLegalMovesFrom(from);
      const chosen = legal.find((m) => m.to === to);
      if (!chosen) return false;
      if (engine.needsPromotion(from, to)) {
        pendingPromotion = { from, to };
        promotionOverlay.hidden = false;
        return true;
      }
      commitMove(from, to);
      return true;
    },
  });

  function showPieceLore(type: PieceSymbol, color: Color, square: Square): void {
    const lore = bundle.pieceLore.find((item) => item.id === type);
    if (!lore) return;
    const side = color === 'w' ? 'White' : 'Black';
    lorePieceName.textContent = `${side} ${PIECE_NAMES[type]} (${square}) — ${lore.title}`;
    lorePieceText.textContent = lore.ceramicForm;
    loreWhisper.hidden = false;
  }

  function renderThemeQuickBar(): void {
    themeQuickBar.innerHTML = '';
    for (const theme of bundle.themes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `theme-chip${theme.id === activeTheme.id ? ' is-active' : ''}`;
      btn.textContent = theme.shortLabel;
      btn.title = theme.name;
      btn.addEventListener('click', () => selectTheme(theme));
      themeQuickBar.appendChild(btn);
    }
  }

  function selectTheme(theme: ThemeEntry): void {
    activeTheme = theme;
    syncCssTheme(theme);
    scene.applyTheme(theme);

    // Pair Kiln theme with Kiln Shimmer shader when coming from Rain modes, and vice versa
    const matchingShader =
      theme.shaderMode === 'kiln'
        ? bundle.shaderPresets.find((s) => s.id === 'kiln-shimmer')
        : bundle.shaderPresets.find((s) => s.id === 'rain-caustics');
    if (matchingShader) {
      activeShader = matchingShader;
      scene.applyShaderPreset(matchingShader);
    }

    renderThemeQuickBar();
    cmsDrawer.updateState(bundle, activeTheme.id, activeShader.id, activeScenario.id);
  }

  function syncUi(): void {
    const snap = engine.getSnapshot();
    const legalMoves = selectedSquare
      ? engine.getLegalMovesFrom(selectedSquare).map((m) => ({
          to: m.to,
          isCapture: Boolean(m.captured),
        }))
      : [];

    scene.syncBoard(snap, selectedSquare, legalMoves);

    // Status pill
    turnSwatch.classList.toggle('is-black', snap.turn === 'b');
    turnStatusPill.classList.toggle('is-check', snap.inCheck || snap.isCheckmate);

    if (snap.isCheckmate) {
      const winner = snap.turn === 'w' ? 'Black' : 'White';
      turnLabel.textContent = `Checkmate · ${winner} wins`;
    } else if (snap.isStalemate) {
      turnLabel.textContent = 'Stalemate · Draw';
    } else if (snap.isDraw) {
      turnLabel.textContent = 'Draw';
    } else if (aiThinking) {
      turnLabel.textContent = 'Black · Engine calculating…';
    } else if (snap.inCheck) {
      turnLabel.textContent = `${snap.turn === 'w' ? 'White' : 'Black'} in Check`;
    } else {
      turnLabel.textContent = `${snap.turn === 'w' ? 'White' : 'Black'} to move`;
    }

    lottieLayer.setThinking(aiThinking, snap.inCheck);

    // Dead (captured) pieces HUD for both sides — Chess.com / Lichess style strips
    const whiteScore = sumMaterial(snap.capturedByWhite);
    const blackScore = sumMaterial(snap.capturedByBlack);
    const renderCapturedSide = (
      target: HTMLElement,
      sideLabel: string,
      pieces: PieceSymbol[],
      victimColor: 'w' | 'b',
      lead: number,
    ) => {
      target.innerHTML = '';

      const head = document.createElement('span');
      head.className = 'player-capture-head';
      const chip = document.createElement('span');
      chip.className = 'player-capture-chip';
      const label = document.createElement('span');
      label.textContent = sideLabel;
      head.append(chip, label);
      target.appendChild(head);

      const iconsWrap = document.createElement('span');
      iconsWrap.className = 'player-capture-icons';
      const sorted = sortCapturedPieces(pieces);
      sorted.forEach((p, idx) => {
        const icon = createDeadPieceSvg(p, victimColor);
        if (idx > 0 && sorted[idx - 1] === p) {
          icon.classList.add('is-same-kind');
        }
        iconsWrap.appendChild(icon);
      });
      target.appendChild(iconsWrap);

      const countEl = document.createElement('span');
      countEl.className = 'captured-count';
      countEl.textContent = `(${pieces.length})`;
      target.appendChild(countEl);

      if (lead > 0) {
        const leadEl = document.createElement('span');
        leadEl.className = 'captured-lead';
        leadEl.textContent = `+${lead}`;
        target.appendChild(leadEl);
      }
    };
    renderCapturedSide(
      capturedByWhiteEl,
      'White',
      snap.capturedByWhite,
      'b',
      whiteScore - blackScore,
    );
    renderCapturedSide(
      capturedByBlackEl,
      gameMode === 'ai' ? 'Black · AI' : 'Black',
      snap.capturedByBlack,
      'w',
      blackScore - whiteScore,
    );

    // Notation strip (last 4 move pairs)
    if (snap.history.length === 0) {
      notationStrip.innerHTML = `<span class="notation-empty">${
        activeScenario.id === 'standard-opening'
          ? 'Drag or click any White piece'
          : `${activeScenario.name} · ${snap.turn === 'w' ? 'White' : 'Black'} to move`
      }</span>`;
    } else {
      const pairs: Array<{ num: number; w?: string; b?: string }> = [];
      for (let i = 0; i < snap.history.length; i++) {
        const rec = snap.history[i];
        const moveNum = Math.floor(i / 2) + 1;
        if (rec.color === 'w') {
          pairs.push({ num: moveNum, w: rec.san });
        } else {
          const last = pairs[pairs.length - 1];
          if (last && !last.b) last.b = rec.san;
          else pairs.push({ num: moveNum, b: rec.san });
        }
      }
      const recent = pairs.slice(-4);
      notationStrip.innerHTML = recent
        .map(
          (p) =>
            `<span class="notation-pair"><span class="notation-num">${p.num}.</span><span>${
              p.w ?? '…'
            }</span>${p.b ? `<span>${p.b}</span>` : ''}</span>`,
        )
        .join('');
    }

    btnUndo.disabled = snap.history.length === 0 || aiThinking;
  }

  function commitMove(from: Square, to: Square, promotion: PieceSymbol = 'q'): void {
    const move = engine.makeMove(from, to, promotion);
    if (!move) return;
    selectedSquare = null;

    if (move.captured || move.isCheck || move.isCheckmate) {
      lottieLayer.triggerBurst();
    }
    syncUi();

    const snap = engine.getSnapshot();
    if (!snap.isGameOver && gameMode === 'ai' && snap.turn === 'b') {
      scheduleAiMove();
    }
  }

  function scheduleAiMove(): void {
    aiThinking = true;
    syncUi();
    window.setTimeout(() => {
      const snap = engine.getSnapshot();
      if (snap.isGameOver || gameMode !== 'ai' || snap.turn !== 'b') {
        aiThinking = false;
        syncUi();
        return;
      }
      const move = chooseAiMove(snap.fen, aiDifficulty);
      aiThinking = false;
      if (move) {
        commitMove(move.from, move.to, move.promotion ?? 'q');
      } else {
        syncUi();
      }
    }, 240);
  }

  function handleSquareInteraction(square: Square): void {
    if (aiThinking || pendingPromotion) return;
    const snap = engine.getSnapshot();
    if (snap.isGameOver) return;
    if (gameMode === 'ai' && snap.turn === 'b') return;

    if (selectedSquare) {
      if (selectedSquare === square) {
        selectedSquare = null;
        syncUi();
        return;
      }
      const legal = engine.getLegalMovesFrom(selectedSquare);
      const chosen = legal.find((m) => m.to === square);
      if (chosen) {
        if (engine.needsPromotion(selectedSquare, square)) {
          pendingPromotion = { from: selectedSquare, to: square };
          promotionOverlay.hidden = false;
          return;
        }
        commitMove(selectedSquare, square);
        return;
      }
    }

    const clickedPiece = snap.pieces.find((p) => p.square === square);
    if (clickedPiece && clickedPiece.color === snap.turn) {
      selectedSquare = square;
    } else {
      selectedSquare = null;
    }
    syncUi();
  }

  function setGameMode(nextMode: GameMode): void {
    gameMode = nextMode;
    btnModeAi.classList.toggle('is-active', nextMode === 'ai');
    btnModeLocal.classList.toggle('is-active', nextMode === 'local');
    btnDifficulty.disabled = nextMode !== 'ai';
    riveWidget.syncBoolean(nextMode === 'local');

    const snap = engine.getSnapshot();
    if (nextMode === 'ai' && snap.turn === 'b' && !snap.isGameOver && !aiThinking) {
      scheduleAiMove();
    }
  }

  // Camera buttons
  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.cam as CameraViewPreset | undefined;
      if (!preset) return;
      document
        .querySelectorAll<HTMLButtonElement>('[data-cam]')
        .forEach((b) => b.classList.toggle('is-active', b === btn));
      scene.setCameraPreset(preset);
    });
  });

  // Undo & Reset
  btnUndo.addEventListener('click', () => {
    if (aiThinking) return;
    selectedSquare = null;
    engine.undoLastMove();
    if (gameMode === 'ai' && engine.getSnapshot().turn === 'b') {
      engine.undoLastMove();
    }
    syncUi();
  });

  btnReset.addEventListener('click', () => {
    aiThinking = false;
    selectedSquare = null;
    engine.reset();
    loreWhisper.hidden = true;
    syncUi();
  });

  // Mode & Difficulty
  btnModeAi.addEventListener('click', () => setGameMode('ai'));
  btnModeLocal.addEventListener('click', () => setGameMode('local'));
  btnDifficulty.addEventListener('click', () => {
    aiDifficulty = ((aiDifficulty % 3) + 1) as AiDifficulty;
    btnDifficulty.textContent = `Lv.${aiDifficulty}`;
  });

  // Promotion dialog
  promotionChoices.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-piece]');
    if (!btn || !pendingPromotion) return;
    const piece = btn.dataset.piece as PieceSymbol;
    const { from, to } = pendingPromotion;
    pendingPromotion = null;
    promotionOverlay.hidden = true;
    commitMove(from, to, piece);
  });

  // Headless CMS Studio Drawer
  const cmsDrawer = new CmsStudioDrawer(
    cmsDrawerBody,
    cmsApiStatus,
    cmsTabs,
    cmsClient,
    bundle,
    activeTheme.id,
    activeShader.id,
    activeScenario.id,
    {
      onSelectTheme: (theme) => selectTheme(theme),
      onSelectShader: (preset) => {
        activeShader = preset;
        scene.applyShaderPreset(preset);
      },
      onLiveShaderUniforms: (preset) => {
        scene.applyShaderPreset(preset);
      },
      onLoadScenario: (sc) => {
        activeScenario = sc;
        aiThinking = false;
        selectedSquare = null;
        engine.loadFen(sc.fen);
        if (sc.recommendedThemeId) {
          const foundTheme = bundle.themes.find((t) => t.id === sc.recommendedThemeId);
          if (foundTheme) {
            activeTheme = foundTheme;
            syncCssTheme(foundTheme);
            scene.applyTheme(foundTheme);
            renderThemeQuickBar();
          }
        }
        if (sc.recommendedShaderId) {
          const foundShader = bundle.shaderPresets.find((s) => s.id === sc.recommendedShaderId);
          if (foundShader) {
            activeShader = foundShader;
            scene.applyShaderPreset(foundShader);
          }
        }
        if (sc.difficulty === 1 || sc.difficulty === 2 || sc.difficulty === 3) {
          aiDifficulty = sc.difficulty;
          btnDifficulty.textContent = `Lv.${aiDifficulty}`;
        }
        syncUi();
      },
      onSaveCurrentAsScenario: async (name, summary) => {
        const slug = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '');
        const created = await cmsClient.createEntry('scenarios', {
          id: `${slug || 'scenario'}-${Date.now().toString().slice(-4)}`,
          name,
          eco: 'CMS',
          summary,
          fen: engine.getFen(),
          recommendedThemeId: activeTheme.id,
          recommendedShaderId: activeShader.id,
          difficulty: aiDifficulty,
        });
        bundle.scenarios = [...bundle.scenarios, created];
        activeScenario = created;
        cmsDrawer.updateState(bundle, activeTheme.id, activeShader.id, activeScenario.id);
      },
      onBundleChanged: (nextBundle) => {
        renderThemeQuickBar();
        cmsDrawer.updateState(nextBundle, activeTheme.id, activeShader.id, activeScenario.id);
      },
    },
  );

  btnOpenCms.addEventListener('click', () => {
    const isHidden = cmsDrawerEl.hidden;
    cmsDrawerEl.hidden = !isHidden;
    btnOpenCms.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
  });

  btnCloseCms.addEventListener('click', () => {
    cmsDrawerEl.hidden = true;
    btnOpenCms.setAttribute('aria-expanded', 'false');
  });

  renderThemeQuickBar();
  syncUi();
}

void bootstrap();

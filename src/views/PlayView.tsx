import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Flag, Handshake, Lightbulb, RotateCcw, Undo2, Share2 } from 'lucide';
import { Icon } from '../ui/Icon';
import { BoardPlayers, CameraCluster, ConfirmMoveBar, NavButtons, PromotionDialog, useBoardKeys } from '../ui/hud';
import { MoveList } from '../ui/MoveList';
import { ResultModal } from '../ui/ResultModal';
import { useStage, DOCK_WIDTH } from './useStage';
import { game, idleDriver } from '../game/GameController';
import { BOTS, botById } from '../engine/bots';
import { lastArchivedId, localDriver, startBotGame } from '../game/drivers';
import { lobbyBot, lobbyBotTc, lobbyColor } from '../app/lobbyState';
import { railContent, themeOverride, toast } from '../app/store';
import { navigate } from '../app/router';
import { parseTcId, tcLabel } from '../../shared/timeControl';
import { lookupOpening, loadOpenings } from '../review/openings';
import { playSound } from '../audio/sound';

const BOT_TCS = ['none', '3+2', '5+0', '10+0', '15+10'];

function useOpeningRail(): void {
  const snap = game.snapshot.value;
  useEffect(() => {
    void loadOpenings().then(() => {
      let name: string | null = null;
      const hist = game.engine.getHistory();
      for (let i = Math.min(snap.ply, hist.length) - 1; i >= 0 && i >= snap.ply - 30; i--) {
        const o = lookupOpening(hist[i].fenAfter);
        if (o) {
          name = `${o.eco} · ${o.name}`;
          break;
        }
      }
      railContent.value = name ? <span class="rail-opening">{name}</span> : <span class="notation-empty">{snap.ply ? 'Out of book' : 'Drag or click a piece to move'}</span>;
    });
  }, [snap.ply, snap.fen]);
}

function BotSetup(): JSX.Element {
  const bot = botById(lobbyBot.value);
  useEffect(() => {
    themeOverride.value = bot.themeId;
  }, [bot.id]);
  void lobbyBot.value;
  const start = () => {
    const tc = lobbyBotTc.value === 'none' ? null : parseTcId(lobbyBotTc.value);
    startBotGame(bot.id, lobbyColor.value, tc ? { initialMs: tc.initial * 1000, incrementMs: tc.increment * 1000 } : null);
  };
  return (
    <>
    <div class="dock-body">
      <h2 class="dock-title">Choose a bot</h2>
      <ul class="bot-list" role="listbox" aria-label="Bots">
        {BOTS.map((b) => (
          <li key={b.id}>
            <button type="button" role="option" aria-selected={b.id === bot.id} class={`bot-row${b.id === bot.id ? ' is-active' : ''}`} onClick={() => (lobbyBot.value = b.id)}>
              <span class="bot-name">{b.name}</span>
              <span class="mono bot-rating">{b.rating}</span>
              <span class="bot-blurb">{b.blurb}</span>
            </button>
          </li>
        ))}
      </ul>
      <div class="field">
        <span class="field-label">Play as</span>
        <div class="seg" role="radiogroup" aria-label="Colour">
          {(['w', 'random', 'b'] as const).map((c) => (
            <button key={c} type="button" role="radio" aria-checked={lobbyColor.value === c} class={`seg-btn${lobbyColor.value === c ? ' is-active' : ''}`} onClick={() => (lobbyColor.value = c)}>
              {c === 'w' ? 'White' : c === 'b' ? 'Black' : 'Random'}
            </button>
          ))}
        </div>
      </div>
      <div class="field">
        <span class="field-label">Clock</span>
        <div class="seg" role="radiogroup" aria-label="Clock">
          {BOT_TCS.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={lobbyBotTc.value === t} class={`seg-btn mono${lobbyBotTc.value === t ? ' is-active' : ''}`} onClick={() => (lobbyBotTc.value = t)}>
              {t === 'none' ? 'Off' : tcLabel(parseTcId(t)!)}
            </button>
          ))}
        </div>
      </div>
    </div>
    <div class="dock-foot is-cta">
      <button type="button" class="btn btn-primary btn-block btn-tall" onClick={start}>
        Play {bot.name} · {bot.rating}
      </button>
    </div>
    </>
  );
}

function LocalSetup(): JSX.Element {
  const [tcId, setTc] = useState('none');
  const start = () => {
    const tc = tcId === 'none' ? null : parseTcId(tcId);
    game.start({
      driver: localDriver(tcId === 'none' ? undefined : tcId),
      players: { w: { name: 'White' }, b: { name: 'Black' } },
      userColor: null,
      clock: tc ? { initialMs: tc.initial * 1000, incrementMs: tc.increment * 1000 } : null,
      title: 'Pass & play',
    });
    playSound('start');
  };
  return (
    <>
    <div class="dock-body">
      <h2 class="dock-title">Pass &amp; play</h2>
      <p class="muted">Two players, one device. The board turns to whoever is to move if you lock it on Flat; otherwise it stays put.</p>
      <div class="field">
        <span class="field-label">Clock</span>
        <div class="seg" role="radiogroup" aria-label="Clock">
          {BOT_TCS.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={tcId === t} class={`seg-btn mono${tcId === t ? ' is-active' : ''}`} onClick={() => setTc(t)}>
              {t === 'none' ? 'Off' : tcLabel(parseTcId(t)!)}
            </button>
          ))}
        </div>
      </div>
    </div>
    <div class="dock-foot is-cta">
      <button type="button" class="btn btn-primary btn-block btn-tall" onClick={start}>
        Start game
      </button>
    </div>
    </>
  );
}

function GameDock({ mode, onNew }: { mode: 'bot' | 'local'; onNew: () => void }): JSX.Element {
  const [tab, setTab] = useState<'moves' | 'info'>('moves');
  const [confirmResign, setConfirmResign] = useState(false);
  const result = game.result.value;
  const driver = game.driver as { hint?: () => void; takeback?: () => void } | null;
  const snap = game.liveSnapshot.value;
  const user = game.userColor.value;

  const resign = () => {
    setConfirmResign(false);
    if (result) return;
    const loser = mode === 'bot' ? user! : snap.turn;
    game.finish({ winner: loser === 'w' ? 'b' : 'w', reason: 'resign' });
  };
  const draw = () => {
    if (result) return;
    if (mode === 'local') {
      game.finish({ winner: null, reason: 'agreement' });
      return;
    }
    // Bots accept a draw only when the engine sees the position as level-ish and the game is long.
    void import('../review/analyzeGame').then(async ({ evaluatePosition }) => {
      const ev = await evaluatePosition(game.engine.getFen(), 10);
      const botColor = user === 'w' ? 'b' : 'w';
      const botView = botColor === 'w' ? ev.cp : -ev.cp;
      if (game.engine.ply >= 30 && botView < 60) game.finish({ winner: null, reason: 'agreement' });
      else toast(`${game.players.value[botColor].name} declines the draw.`);
    });
  };

  return (
    <aside class="dock" aria-label="Game panel">
      <div class="dock-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'moves'} class={`dock-tab${tab === 'moves' ? ' is-active' : ''}`} onClick={() => setTab('moves')}>
          Moves
        </button>
        <button type="button" role="tab" aria-selected={tab === 'info'} class={`dock-tab${tab === 'info' ? ' is-active' : ''}`} onClick={() => setTab('info')}>
          Info
        </button>
      </div>
      <div class="dock-body">
        {tab === 'moves' ? (
          <MoveList emptyText={mode === 'bot' ? 'Your move — or wait for the bot if it has White.' : 'White to move.'} />
        ) : (
          <GameInfo />
        )}
      </div>
      <div class="dock-foot">
        <NavButtons />
        <div class="action-bar">
          {mode === 'bot' && !result && (
            <>
              <button type="button" class="util-btn icon-btn" title="Hint" aria-label="Hint" onClick={() => driver?.hint?.()}>
                <Icon node={Lightbulb} />
              </button>
              <button type="button" class="util-btn icon-btn" title="Take back" aria-label="Take back" onClick={() => driver?.takeback?.()} disabled={game.engine.ply === 0}>
                <Icon node={Undo2} />
              </button>
            </>
          )}
          {!result && (
            <>
              <button type="button" class="util-btn icon-btn" title={mode === 'local' ? 'Agree a draw' : 'Offer a draw'} aria-label="Draw" onClick={draw} disabled={game.engine.ply < 2}>
                <Icon node={Handshake} />
              </button>
              {confirmResign ? (
                <span class="confirm-inline">
                  <button type="button" class="btn btn-small btn-danger" onClick={resign}>
                    Resign
                  </button>
                  <button type="button" class="btn btn-small" onClick={() => setConfirmResign(false)}>
                    Keep playing
                  </button>
                </span>
              ) : (
                <button type="button" class="util-btn icon-btn" title="Resign" aria-label="Resign" onClick={() => setConfirmResign(true)} disabled={game.engine.ply < 1}>
                  <Icon node={Flag} />
                </button>
              )}
            </>
          )}
          {result && (
            <>
              <button type="button" class="btn btn-small" onClick={() => navigate(`/review/local/${lastArchivedId.value}`)} disabled={!lastArchivedId.value}>
                Game review
              </button>
              <button type="button" class="btn btn-small btn-primary" onClick={onNew}>
                <Icon node={RotateCcw} size={14} /> New
              </button>
            </>
          )}
          <button type="button" class="util-btn icon-btn" title="Copy PGN" aria-label="Copy PGN" onClick={() => void navigator.clipboard?.writeText(game.pgn()).then(() => toast('PGN copied'))}>
            <Icon node={Share2} />
          </button>
        </div>
      </div>
    </aside>
  );
}

function GameInfo(): JSX.Element {
  const p = game.players.value;
  const c = game.clock.value;
  return (
    <dl class="info-list">
      <dt>Event</dt>
      <dd>{game.title.value || '—'}</dd>
      <dt>White</dt>
      <dd>{p.w.name}</dd>
      <dt>Black</dt>
      <dd>{p.b.name}</dd>
      <dt>Clock</dt>
      <dd class="mono">{c.enabled ? `+${c.incrementMs / 1000}s per move` : 'untimed'}</dd>
      <dt>Moves</dt>
      <dd class="mono">{Math.ceil(game.liveSnapshot.value.ply / 2)}</dd>
    </dl>
  );
}

function isActiveSession(mode: 'bot' | 'local'): boolean {
  void game.version.value;
  const d = game.driver;
  return Boolean(d && d.kind === mode && !d.idle);
}

export function PlayView({ mode }: { mode: 'bot' | 'local' }): JSX.Element {
  const active = isActiveSession(mode);
  useStage({ right: DOCK_WIDTH + 24, interactive: true }, [mode]);
  useBoardKeys(active);
  useOpeningRail();
  const [showResult, setShowResult] = useState(true);

  useEffect(() => {
    if (!isActiveSession(mode)) {
      game.start({ driver: idleDriver(mode), players: { w: { name: 'White' }, b: { name: 'Black' } } });
    }
    return () => {
      themeOverride.value = null;
    };
  }, [mode]);

  useEffect(() => {
    if (game.result.value) setShowResult(true);
  }, [game.result.value]);

  if (!active) {
    return <aside class="dock" aria-label="Game setup">{mode === 'bot' ? <BotSetup /> : <LocalSetup />}</aside>;
  }

  const newGame = () => {
    setShowResult(false);
    game.arrows.value = [];
    game.start({ driver: idleDriver(mode), players: { w: { name: 'White' }, b: { name: 'Black' } } });
  };

  return (
    <>
      <BoardPlayers />
      <CameraCluster />
      <GameDock mode={mode} onNew={newGame} />
      <PromotionDialog />
      <ConfirmMoveBar />
      {showResult && game.result.value && (
        <ResultModal
          onClose={() => setShowResult(false)}
          actions={[
            { label: 'Game review', primary: true, run: () => navigate(`/review/local/${lastArchivedId.value}`), disabled: !lastArchivedId.value },
            { label: mode === 'bot' ? 'New bot game' : 'New game', run: newGame },
          ]}
        />
      )}
    </>
  );
}

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Chess } from 'chess.js';
import { Copy, FlipVertical2, RotateCcw, Upload } from 'lucide';
import { Icon } from '../ui/Icon';
import { CameraCluster, EvalBar, NavButtons, PromotionDialog, useBoardKeys } from '../ui/hud';
import { MoveList } from '../ui/MoveList';
import { useStage, DOCK_WIDTH } from './useStage';
import { game } from '../game/GameController';
import { analysisDriver } from '../game/drivers';
import { getAnalysisEngine, toWhiteCp, type EngineLine } from '../engine/stockfish';
import { pvToSan } from '../review/classify';
import { loadOpenings, lookupOpening } from '../review/openings';
import { route } from '../app/router';
import { railContent, toast } from '../app/store';
import { getLocalGame } from '../game/archive';
import { START_FEN } from '../chess/engine';

interface LiveEval {
  fen: string;
  depth: number;
  lines: EngineLine[];
}

function formatScore(line: EngineLine, stm: 'w' | 'b'): string {
  if (line.mate !== undefined) {
    const m = stm === 'w' ? line.mate : -line.mate;
    return m > 0 ? `+M${m}` : `-M${Math.abs(m)}`;
  }
  const cp = toWhiteCp(line, stm) / 100;
  return `${cp >= 0 ? '+' : ''}${cp.toFixed(2)}`;
}

/** Streams multi-PV analysis for whatever position is on the board. */
function useEngine(enabled: boolean, multipv: number): LiveEval | null {
  const [ev, setEv] = useState<LiveEval | null>(null);
  const fen = game.snapshot.value.fen;
  useEffect(() => {
    if (!enabled) {
      getAnalysisEngine().stop();
      setEv(null);
      return;
    }
    const chess = new Chess(fen);
    if (chess.isGameOver()) {
      setEv({ fen, depth: 0, lines: [] });
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      void getAnalysisEngine()
        .search(fen, { depth: 24, multipv }, (lines) => {
          if (live && lines.length) setEv({ fen, depth: lines[0].depth, lines: lines.slice() });
        })
        .catch(() => undefined);
    }, 90);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [fen, enabled, multipv]);
  useEffect(() => () => getAnalysisEngine().stop(), []);
  return ev && ev.fen === fen ? ev : null;
}

function ImportPanel(): JSX.Element {
  const [text, setText] = useState('');
  const load = () => {
    const t = text.trim();
    if (!t) return;
    try {
      if (/^\s*([rnbqkpRNBQKP1-8]+\/){7}/.test(t)) {
        new Chess(t);
        game.start({ driver: analysisDriver(), fen: t, title: 'Analysis' });
      } else {
        const probe = new Chess();
        probe.loadPgn(t);
        const hist = probe.history({ verbose: true });
        const startFen = probe.getHeaders().FEN ?? START_FEN;
        const headers = probe.getHeaders();
        game.start({
          driver: analysisDriver(),
          fen: startFen,
          uciMoves: hist.map((m) => m.from + m.to + (m.promotion ?? '')),
          title: headers.Event && headers.Event !== '?' ? headers.Event : 'Imported game',
          players: { w: { name: headers.White ?? 'White' }, b: { name: headers.Black ?? 'Black' } },
        });
      }
      setText('');
      toast('Position loaded', 'success');
    } catch {
      toast('That is not a valid FEN or PGN.', 'error');
    }
  };
  return (
    <div class="import-panel">
      <label class="field">
        <span class="field-label">Paste FEN or PGN</span>
        <textarea class="text-input mono" rows={5} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} spellcheck={false} />
      </label>
      <button type="button" class="btn btn-primary btn-block" onClick={load} disabled={!text.trim()}>
        <Icon node={Upload} size={15} /> Load
      </button>
      <div class="field">
        <span class="field-label">Current FEN</span>
        <div class="copy-row">
          <code class="mono copy-text">{game.snapshot.value.fen}</code>
          <button type="button" class="util-btn icon-btn" aria-label="Copy FEN" onClick={() => void navigator.clipboard?.writeText(game.snapshot.value.fen).then(() => toast('FEN copied'))}>
            <Icon node={Copy} />
          </button>
        </div>
      </div>
      <button type="button" class="btn btn-block" onClick={() => void navigator.clipboard?.writeText(game.pgn()).then(() => toast('PGN copied'))}>
        <Icon node={Copy} size={15} /> Copy PGN
      </button>
    </div>
  );
}

export function AnalysisView(): JSX.Element {
  useStage({ right: DOCK_WIDTH + 24, interactive: true }, []);
  useBoardKeys(true);
  const [engineOn, setEngineOn] = useState(true);
  const [multipv, setMultipv] = useState(3);
  const [tab, setTab] = useState<'lines' | 'import'>('lines');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = route.value.query;
    const local = q.get('game') ? getLocalGame(q.get('game')!) : null;
    // Keep a finished game on the board if we arrived from a game screen.
    const carry = !q.get('fen') && !local && game.engine.ply > 0 && game.kind.value !== 'analysis' && game.kind.value !== 'spectate';
    if (local) {
      game.start({ driver: analysisDriver(), fen: local.startFen, uciMoves: local.moves, players: local.players, title: 'Analysis', orientation: local.userColor ?? 'w' });
    } else if (carry) {
      const moves = game.engine.getUciMoves();
      const fen = game.engine.startFen;
      const players = game.players.value;
      const orient = game.orientation.value;
      game.start({ driver: analysisDriver(), fen, uciMoves: moves, players, title: 'Analysis', orientation: orient });
    } else {
      let fen = q.get('fen') ?? START_FEN;
      try {
        new Chess(fen);
      } catch {
        fen = START_FEN;
      }
      game.start({ driver: analysisDriver(), fen, title: 'Analysis' });
    }
    const ply = Number(q.get('ply'));
    if (ply) game.navigate(ply);
  }, []);

  const ev = useEngine(engineOn, multipv);
  const snap = game.snapshot.value;
  const stm = snap.turn;

  // Best-move arrows on the board.
  useEffect(() => {
    if (!ev?.lines.length) {
      game.arrows.value = [];
      return;
    }
    game.arrows.value = ev.lines
      .filter((l) => l.pv[0])
      .slice(0, 3)
      .map((l, i) => ({
        from: l.pv[0].slice(0, 2) as never,
        to: l.pv[0].slice(2, 4) as never,
        color: i === 0 ? '#8fbf5a' : '#6f9ccf',
        opacity: i === 0 ? 0.85 : 0.5,
        width: i === 0 ? 1 : 0.7,
      }));
  }, [ev?.lines[0]?.pv[0], ev?.lines[1]?.pv[0], ev?.lines[2]?.pv[0]]);
  useEffect(() => () => void (game.arrows.value = []), []);

  useEffect(() => {
    void loadOpenings().then(() => {
      const o = lookupOpening(snap.fen);
      railContent.value = o ? <span class="rail-opening">{o.eco} · {o.name}</span> : <span class="notation-empty">Analysis board · drag pieces freely</span>;
    });
  }, [snap.fen]);

  const top = ev?.lines[0];
  const cpWhite = top ? toWhiteCp(top, stm) : 0;
  const mateWhite = top?.mate !== undefined ? (stm === 'w' ? top.mate : -top.mate) : null;

  return (
    <>
      <div class="eval-bar-slot">{engineOn && <EvalBar cp={cpWhite} mate={mateWhite} />}</div>
      <CameraCluster />
      <PromotionDialog />
      <aside class="dock" aria-label="Analysis">
        <div class="dock-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'lines'} class={`dock-tab${tab === 'lines' ? ' is-active' : ''}`} onClick={() => setTab('lines')}>
            Engine
          </button>
          <button type="button" role="tab" aria-selected={tab === 'import'} class={`dock-tab${tab === 'import' ? ' is-active' : ''}`} onClick={() => setTab('import')}>
            Import / export
          </button>
        </div>
        <div class="dock-body">
          {tab === 'lines' ? (
            <>
              <div class="engine-head">
                <label class="switch">
                  <input type="checkbox" checked={engineOn} onChange={(e) => setEngineOn((e.target as HTMLInputElement).checked)} />
                  <span>Stockfish 19</span>
                </label>
                <span class="mono muted">{engineOn ? (ev ? `depth ${ev.depth}` : 'thinking…') : 'off'}</span>
                <select class="select-input" value={multipv} onChange={(e) => setMultipv(Number((e.target as HTMLSelectElement).value))} aria-label="Number of lines">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'line' : 'lines'}
                    </option>
                  ))}
                </select>
              </div>
              {engineOn && (
                <ol class="engine-lines">
                  {(ev?.lines ?? []).map((l) => (
                    <li key={l.multipv} class="engine-line">
                      <span class={`engine-score mono${(l.mate ?? l.cp ?? 0) * (stm === 'w' ? 1 : -1) >= 0 ? ' is-white' : ' is-black'}`}>{formatScore(l, stm)}</span>
                      <button type="button" class="engine-pv mono" title="Play this line's first move" onClick={() => l.pv[0] && game.tryUserMove(l.pv[0].slice(0, 2) as never, l.pv[0].slice(2, 4) as never, (l.pv[0][4] as never) || undefined)}>
                        {pvToSan(snap.fen, l.pv, 10).join(' ')}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <MoveList emptyText="Make moves on the board, or import a game." />
            </>
          ) : (
            <ImportPanel />
          )}
        </div>
        <div class="dock-foot">
          <NavButtons
            extra={
              <>
                <button type="button" class="util-btn icon-btn" aria-label="Flip board" title="Flip (F)" onClick={() => game.flip()}>
                  <Icon node={FlipVertical2} />
                </button>
                <button type="button" class="util-btn icon-btn" aria-label="Reset to start" title="New board" onClick={() => game.start({ driver: analysisDriver(), title: 'Analysis' })}>
                  <Icon node={RotateCcw} />
                </button>
              </>
            }
          />
        </div>
      </aside>
    </>
  );
}

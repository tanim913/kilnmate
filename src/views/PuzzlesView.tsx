import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Lightbulb, Eye, ChevronRight, Zap, Calendar, Target, X as XIcon, Check } from 'lucide';
import { Icon } from '../ui/Icon';
import { CameraCluster, PromotionDialog } from '../ui/hud';
import { useStage, DOCK_WIDTH } from './useStage';
import { href, navigate, route } from '../app/router';
import { railContent } from '../app/store';
import { runPuzzle } from '../puzzles/runner';
import {
  currentPuzzleRating,
  dailyPuzzleMeta,
  loadPuzzleIndex,
  nextPuzzle,
  puzzleThemes,
  rushBest,
  rushSequence,
  saveRush,
  submitPuzzle,
  THEME_LABEL,
  type Puzzle,
} from '../puzzles/puzzleData';
import { formatClock } from '../../shared/timeControl';
import { playSound } from '../audio/sound';
import { game } from '../game/GameController';

type Status = 'loading' | 'solving' | 'wrong' | 'solved' | 'failed' | 'empty';

function PuzzleTabs({ mode }: { mode: string }): JSX.Element {
  const tabs: Array<[string, string, typeof Target]> = [
    ['', 'Rated', Target],
    ['rush', 'Rush', Zap],
    ['daily', 'Daily', Calendar],
  ];
  return (
    <div class="dock-tabs" role="tablist">
      {tabs.map(([id, label, icon]) => (
        <a key={id} role="tab" aria-selected={mode === id} class={`dock-tab${mode === id ? ' is-active' : ''}`} href={href(id ? `/puzzles/${id}` : '/puzzles')}>
          <Icon node={icon} size={14} /> {label}
        </a>
      ))}
    </div>
  );
}

function RatedPuzzles({ daily }: { daily: boolean }): JSX.Element {
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [delta, setDelta] = useState<number | null>(null);
  const [streak, setStreak] = useState(0);
  const theme = route.value.query.get('theme') ?? '';
  const ctl = useRef<ReturnType<typeof runPuzzle> | null>(null);
  const submitted = useRef(false);

  const load = async () => {
    setStatus('loading');
    setDelta(null);
    submitted.current = false;
    let p: Puzzle | null;
    if (daily) {
      await loadPuzzleIndex();
      p = dailyPuzzleMeta();
    } else p = await nextPuzzle(currentPuzzleRating(), theme || undefined);
    if (!p) {
      setStatus('empty');
      return;
    }
    setPuzzle(p);
    setStatus('solving');
    ctl.current = runPuzzle(
      { fen: p.fen, moves: p.moves, setupMove: true },
      {
        onSolved: (clean) => {
          setStatus(clean ? 'solved' : 'failed');
          if (clean) setStreak((s) => s + 1);
          if (!submitted.current && !daily) {
            submitted.current = true;
            void submitPuzzle(p!, clean).then(setDelta);
          }
        },
        onMistake: () => {
          setStatus('wrong');
          setStreak(0);
          if (!submitted.current && !daily) {
            submitted.current = true;
            void submitPuzzle(p!, false).then(setDelta);
          }
          window.setTimeout(() => setStatus((s) => (s === 'wrong' ? 'solving' : s)), 900);
        },
      },
      { title: daily ? 'Daily puzzle' : 'Puzzle' },
    );
  };

  useEffect(() => {
    void load();
  }, [daily, theme]);

  useEffect(() => {
    railContent.value = puzzle ? (
      <span class="rail-opening">
        {daily ? 'Daily puzzle' : 'Puzzle'} · <span class="mono">{puzzle.rating}</span> · {puzzle.themes.slice(0, 3).map((t) => THEME_LABEL[t] ?? t).join(', ')}
      </span>
    ) : null;
  }, [puzzle?.id]);

  const toMove = ctl.current?.userColor === 'b' ? 'Black' : 'White';
  return (
    <>
      <div class="dock-body">
        <div class="puzzle-head">
          <div>
            <h2 class="dock-title">{daily ? new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : 'Find the best move'}</h2>
            {status !== 'loading' && status !== 'empty' && <p class="muted">{toMove} to move</p>}
          </div>
          {!daily && (
            <div class="puzzle-rating">
              <span class="mono big">{currentPuzzleRating()}</span>
              {delta !== null && <span class={`delta mono ${delta >= 0 ? 'is-up' : 'is-down'}`}>{delta >= 0 ? `+${delta}` : delta}</span>}
            </div>
          )}
        </div>
        <div class={`puzzle-status is-${status}`} role="status" aria-live="polite">
          {status === 'loading' && 'Setting up the position…'}
          {status === 'empty' && 'The puzzle set is not available on this build.'}
          {status === 'solving' && 'Your move.'}
          {status === 'wrong' && (
            <>
              <Icon node={XIcon} size={16} /> Not that one. Try again.
            </>
          )}
          {status === 'solved' && (
            <>
              <Icon node={Check} size={16} /> Solved{streak > 1 ? ` · streak ${streak}` : ''}
            </>
          )}
          {status === 'failed' && 'Solved with help. It counts as a miss.'}
        </div>
        {!daily && (
          <div class="field">
            <span class="field-label">Theme</span>
            <select class="select-input" value={theme} onChange={(e) => navigate(`/puzzles${(e.target as HTMLSelectElement).value ? `?theme=${(e.target as HTMLSelectElement).value}` : ''}`, { replace: true })}>
              <option value="">Mixed</option>
              {puzzleThemes().map((t) => (
                <option key={t} value={t}>
                  {THEME_LABEL[t] ?? t}
                </option>
              ))}
            </select>
          </div>
        )}
        {puzzle && (
          <p class="muted small">
            Puzzle <span class="mono">{puzzle.id}</span> from the Lichess open database (CC0).
          </p>
        )}
      </div>
      <div class="dock-foot">
        <div class="action-bar">
          <button type="button" class="util-btn icon-btn" title="Hint" aria-label="Hint" disabled={status !== 'solving'} onClick={() => ctl.current?.hint()}>
            <Icon node={Lightbulb} />
          </button>
          <button
            type="button"
            class="util-btn icon-btn"
            title="Show solution"
            aria-label="Show solution"
            disabled={status !== 'solving' && status !== 'wrong'}
            onClick={() => {
              if (!submitted.current && !daily && puzzle) {
                submitted.current = true;
                void submitPuzzle(puzzle, false).then(setDelta);
              }
              setStatus('failed');
              void ctl.current?.showSolution();
            }}
          >
            <Icon node={Eye} />
          </button>
        </div>
        {!daily && (
          <button type="button" class="btn btn-primary" onClick={() => void load()} disabled={status === 'loading'}>
            Next puzzle <Icon node={ChevronRight} size={15} />
          </button>
        )}
        {daily && (status === 'solved' || status === 'failed') && (
          <a class="btn btn-primary" href={href('/puzzles')}>
            Rated puzzles <Icon node={ChevronRight} size={15} />
          </a>
        )}
      </div>
    </>
  );
}

const RUSH_MODES: Array<{ id: string; label: string; ms: number | null }> = [
  { id: '3min', label: '3 minutes', ms: 180_000 },
  { id: '5min', label: '5 minutes', ms: 300_000 },
  { id: 'survival', label: 'Survival', ms: null },
];

function Rush(): JSX.Element {
  const [mode, setMode] = useState(RUSH_MODES[0]);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'running' | 'over'>('idle');
  const [score, setScore] = useState(0);
  const [strikes, setStrikes] = useState(0);
  const [endsAt, setEndsAt] = useState(0);
  const [, tick] = useState(0);
  const seq = useRef<Puzzle[]>([]);
  const pos = useRef(0);
  const st = useRef({ score: 0, strikes: 0, over: false });

  const finish = () => {
    if (st.current.over) return;
    st.current.over = true;
    setPhase('over');
    game.stop();
    playSound('end');
    void saveRush(mode.id, st.current.score);
  };

  const playNext = () => {
    if (st.current.over) return;
    const p = seq.current[pos.current++];
    if (!p) {
      finish();
      return;
    }
    let missed = false;
    runPuzzle(
      { fen: p.fen, moves: p.moves, setupMove: true },
      {
        onSolved: () => {
          if (!missed) {
            st.current.score++;
            setScore(st.current.score);
          }
          window.setTimeout(playNext, 350);
        },
        onMistake: () => {
          if (missed) return;
          missed = true;
          st.current.strikes++;
          setStrikes(st.current.strikes);
          if (st.current.strikes >= 3) window.setTimeout(finish, 500);
          else window.setTimeout(playNext, 700);
        },
      },
      { title: 'Puzzle Rush', replyDelay: 180 },
    );
  };

  const start = async () => {
    setPhase('loading');
    st.current = { score: 0, strikes: 0, over: false };
    setScore(0);
    setStrikes(0);
    seq.current = await rushSequence(70);
    pos.current = 0;
    if (!seq.current.length) {
      setPhase('idle');
      return;
    }
    setPhase('running');
    playSound('start');
    if (mode.ms) setEndsAt(performance.now() + mode.ms);
    playNext();
  };

  useEffect(() => {
    if (phase !== 'running' || !mode.ms) return;
    const id = window.setInterval(() => {
      tick((x) => x + 1);
      if (performance.now() >= endsAt) finish();
    }, 200);
    return () => window.clearInterval(id);
  }, [phase, endsAt]);

  useEffect(() => () => void (st.current.over = true), []);

  useEffect(() => {
    railContent.value = <span class="rail-opening">Puzzle Rush · {mode.label}</span>;
  }, [mode.id]);

  const left = mode.ms ? Math.max(0, endsAt - performance.now()) : 0;
  return (
    <div class="dock-body">
      <h2 class="dock-title">Puzzle Rush</h2>
      {phase === 'idle' || phase === 'loading' ? (
        <>
          <p class="muted">Solve as many as you can. Puzzles get harder as you go. Three mistakes and you're out.</p>
          <div class="seg" role="radiogroup" aria-label="Rush mode">
            {RUSH_MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={mode.id === m.id} class={`seg-btn${mode.id === m.id ? ' is-active' : ''}`} onClick={() => setMode(m)}>
                {m.label}
              </button>
            ))}
          </div>
          <p class="muted small">
            Best: <span class="mono">{rushBest(mode.id)}</span>
          </p>
          <button type="button" class="btn btn-primary btn-block btn-tall" onClick={() => void start()} disabled={phase === 'loading'}>
            <Icon node={Zap} size={16} /> {phase === 'loading' ? 'Loading puzzles…' : 'Start'}
          </button>
        </>
      ) : (
        <div class="rush-board">
          <div class="rush-score">
            <span class="mono rush-num">{score}</span>
            <span class="muted">solved</span>
          </div>
          {mode.ms && <span class={`clock${left < 20_000 ? ' is-low' : ''} is-running`}>{formatClock(left)}</span>}
          <div class="rush-strikes" aria-label={`${strikes} of 3 strikes`}>
            {[0, 1, 2].map((i) => (
              <span key={i} class={`strike${i < strikes ? ' is-hit' : ''}`}>
                <Icon node={XIcon} size={14} />
              </span>
            ))}
          </div>
          {phase === 'over' && (
            <div class="rush-over">
              <p>
                Final score <b class="mono">{score}</b>
                {score >= rushBest(mode.id) && score > 0 ? ' · new best' : ''}
              </p>
              <button type="button" class="btn btn-primary btn-block" onClick={() => setPhase('idle')}>
                Play again
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function PuzzlesView({ mode }: { mode?: string }): JSX.Element {
  useStage({ right: DOCK_WIDTH + 24, interactive: true }, [mode]);
  const m = mode === 'rush' || mode === 'daily' ? mode : '';
  return (
    <>
      <CameraCluster />
      <PromotionDialog />
      <aside class="dock" aria-label="Puzzles">
        <PuzzleTabs mode={m} />
        {m === 'rush' ? <Rush /> : <RatedPuzzles key={m} daily={m === 'daily'} />}
      </aside>
    </>
  );
}

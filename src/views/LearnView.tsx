import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Check, ChevronLeft, ChevronRight, RotateCcw, Microscope, BookOpen } from 'lucide';
import { Icon } from '../ui/Icon';
import { PromotionDialog } from '../ui/hud';
import { useStage, DOCK_WIDTH, LEDGER_WIDTH } from './useStage';
import { href, navigate } from '../app/router';
import { railContent } from '../app/store';
import { game, idleDriver, showIdleBoard } from '../game/GameController';
import { runPuzzle } from '../puzzles/runner';
import { isComplete, lessonById, lessonProgress, nextLesson, recordStep, units, type Lesson, type LessonStep } from '../learn/lessons';
import { playSound } from '../audio/sound';
import { parseUci } from '../chess/engine';

function LessonIndex(): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, []);
  useEffect(() => {
    showIdleBoard('lesson');
    railContent.value = <span class="notation-empty">Learn · lessons, then puzzles and review</span>;
  }, []);
  const next = nextLesson();
  const done = Object.keys(lessonProgress.value).filter((id) => {
    const l = lessonById(id);
    return l && isComplete(l);
  }).length;
  return (
    <section class="ledger" aria-label="Lessons">
      <header class="ledger-head">
        <h1 class="ledger-title">Learn</h1>
        <p class="ledger-lede">Short, hands-on lessons. Every step is played on the board.</p>
        <div class="ledger-actions">
          {next && (
            <a class="btn btn-primary" href={href(`/learn/${next.id}`)}>
              <Icon node={BookOpen} size={15} /> {done ? 'Continue' : 'Start'}: {next.title}
            </a>
          )}
          <a class="btn" href={href('/analysis')}>
            <Icon node={Microscope} size={15} /> Analysis board
          </a>
          <a class="btn" href={href('/games')}>
            Review your games
          </a>
        </div>
      </header>
      {units().map((u) => (
        <section key={u.unit} class="ledger-section">
          <h2 class="section-label">{u.unit}</h2>
          <ol class="lesson-list">
            {u.lessons.map((l) => {
              const prog = lessonProgress.value[l.id] ?? 0;
              const complete = isComplete(l);
              return (
                <li key={l.id}>
                  <a class={`lesson-row${complete ? ' is-complete' : ''}`} href={href(`/learn/${l.id}`)}>
                    <span class="lesson-check" aria-hidden="true">
                      {complete ? <Icon node={Check} size={14} /> : null}
                    </span>
                    <span class="lesson-text">
                      <span class="lesson-title">{l.title}</span>
                      <span class="lesson-summary">{l.summary}</span>
                    </span>
                    <span class="mono muted small">
                      {Math.min(prog, l.steps.length)}/{l.steps.length}
                    </span>
                  </a>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <p class="muted small">
        {done} of {units().reduce((n, u) => n + u.lessons.length, 0)} lessons complete.
      </p>
    </section>
  );
}

type StepState = 'reading' | 'playing' | 'wrong' | 'done';

function setupStep(step: LessonStep, onDone: () => void, onWrong: () => void): void {
  game.arrows.value = [];
  const applyDecor = () => {
    game.arrows.value = (step.arrows ?? []).map(([a, b]) => ({ from: a as never, to: b as never, color: '#d9a441', opacity: 0.7 }));
    game.marks.value = (step.marks ?? []) as never[];
  };
  if (step.moves?.length) {
    runPuzzle({ fen: step.fen, moves: step.moves.concat(), setupMove: false }, { onSolved: onDone, onMistake: onWrong }, { title: 'Lesson' });
    // Alternative first moves are accepted by swapping the expected line when the user plays one.
    if (step.alts?.length) {
      const d = game.driver!;
      const inner = d.onUserMove!;
      d.onUserMove = (rec) => {
        if (game.engine.ply === 1 && step.alts!.includes(rec.uci)) {
          playSound('correct');
          onDone();
          return;
        }
        return inner(rec);
      };
    }
  } else if (step.goal) {
    const color = step.fen.split(' ')[1] === 'b' ? 'b' : 'w';
    game.start({
      driver: {
        kind: 'lesson',
        canMove: (c) => c === color && !game.result.value,
        onUserMove: (rec) => {
          const ok = step.goal === 'mate' ? game.engine.ruleResult()?.reason === 'checkmate' : rec.isCheck;
          if (ok) {
            playSound('correct');
            onDone();
          } else {
            playSound('wrong');
            onWrong();
            window.setTimeout(() => game.undo(1), 650);
          }
        },
      },
      fen: step.fen,
      orientation: color,
      userColor: color,
      title: 'Lesson',
    });
  } else {
    const color = step.fen.split(' ')[1] === 'b' ? 'b' : 'w';
    game.start({ driver: idleDriver('lesson'), fen: step.fen, orientation: color === 'b' && !step.moves ? 'w' : color, title: 'Lesson' });
  }
  applyDecor();
}

function LessonPlayer({ lesson }: { lesson: Lesson }): JSX.Element {
  useStage({ right: DOCK_WIDTH + 24, interactive: true }, [lesson.id]);
  const [i, setI] = useState(() => Math.min(lessonProgress.value[lesson.id] ?? 0, lesson.steps.length - 1));
  const [state, setState] = useState<StepState>('reading');
  const step = lesson.steps[i];
  const interactive = Boolean(step.moves?.length || step.goal);

  const startStep = () => {
    setState(interactive ? 'playing' : 'reading');
    setupStep(
      step,
      () => {
        setState('done');
        recordStep(lesson.id, i + 1);
      },
      () => {
        setState('wrong');
        window.setTimeout(() => setState((s) => (s === 'wrong' ? 'playing' : s)), 1100);
      },
    );
  };

  useEffect(() => {
    startStep();
    railContent.value = (
      <span class="rail-opening">
        {lesson.unit} · {lesson.title} · step {i + 1}/{lesson.steps.length}
      </span>
    );
  }, [lesson.id, i]);

  useEffect(() => () => void ((game.arrows.value = []), (game.marks.value = [])), []);

  const last = i >= lesson.steps.length - 1;
  const canAdvance = state === 'done' || state === 'reading';
  const advance = () => {
    if (!interactive) recordStep(lesson.id, i + 1);
    if (!last) setI(i + 1);
    else {
      const nxt = nextLesson();
      navigate(nxt ? `/learn/${nxt.id}` : '/learn');
    }
  };
  const showHint = () => {
    const m = step.moves?.[game.engine.ply];
    if (m) game.marks.value = [parseUci(m).from];
  };

  return (
    <>
      <PromotionDialog />
      <aside class="dock" aria-label="Lesson">
        <div class="dock-body">
          <a class="back-link" href={href('/learn')}>
            <Icon node={ChevronLeft} size={14} /> All lessons
          </a>
          <p class="section-label">{lesson.unit}</p>
          <h2 class="dock-title">{lesson.title}</h2>
          <ol class="step-dots" aria-label="Steps">
            {lesson.steps.map((_, k) => (
              <li key={k} class={`step-dot${k < i || (k === i && state === 'done') ? ' is-done' : ''}${k === i ? ' is-current' : ''}`}>
                <button type="button" aria-label={`Step ${k + 1}`} onClick={() => k <= (lessonProgress.value[lesson.id] ?? 0) && setI(k)} />
              </li>
            ))}
          </ol>
          <p class="lesson-step-text">{step.text}</p>
          {state === 'wrong' && <p class="puzzle-status is-wrong">Not quite. Try another move.</p>}
          {state === 'done' && step.done && (
            <p class="puzzle-status is-solved">
              <Icon node={Check} size={15} /> {step.done}
            </p>
          )}
        </div>
        <div class="dock-foot">
          <div class="action-bar">
            {interactive && (
              <>
                <button type="button" class="util-btn icon-btn" title="Restart step" aria-label="Restart step" onClick={startStep}>
                  <Icon node={RotateCcw} />
                </button>
                {step.moves?.length ? (
                  <button type="button" class="btn btn-small" onClick={showHint} disabled={state === 'done'}>
                    Hint
                  </button>
                ) : null}
              </>
            )}
          </div>
          <button type="button" class="btn btn-primary" onClick={advance} disabled={!canAdvance}>
            {last ? 'Finish' : 'Next'} <Icon node={ChevronRight} size={15} />
          </button>
        </div>
      </aside>
    </>
  );
}

export function LearnView({ lessonId }: { lessonId?: string }): JSX.Element {
  const lesson = lessonById(lessonId);
  if (!lesson) return <LessonIndex />;
  return <LessonPlayer key={lesson.id} lesson={lesson} />;
}

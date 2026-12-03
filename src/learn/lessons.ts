import { signal } from '@preact/signals';
import lessonData from '../../cms-data/lessons.json';
import { supabase } from '../net/supabase';
import { session } from '../net/auth';

export interface LessonStep {
  fen: string;
  text: string;
  /** Expected line: user move, scripted reply, user move, ... (uci). */
  moves?: string[];
  /** Other first moves accepted. */
  alts?: string[];
  /** Any move reaching this goal is accepted. */
  goal?: 'mate' | 'check';
  arrows?: [string, string][];
  marks?: string[];
  done?: string;
}

export interface Lesson {
  id: string;
  unit: string;
  title: string;
  summary: string;
  steps: LessonStep[];
}

export const LESSONS = lessonData as Lesson[];

const KEY = 'kilnmate.lessons.v1';
export const lessonProgress = signal<Record<string, number>>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, number>;
    } catch {
      return {};
    }
  })(),
);

export function lessonById(id: string | undefined): Lesson | null {
  return LESSONS.find((l) => l.id === id) ?? null;
}

export function isComplete(l: Lesson): boolean {
  return (lessonProgress.value[l.id] ?? 0) >= l.steps.length;
}

export function nextLesson(): Lesson | null {
  return LESSONS.find((l) => !isComplete(l)) ?? null;
}

export function units(): Array<{ unit: string; lessons: Lesson[] }> {
  const out: Array<{ unit: string; lessons: Lesson[] }> = [];
  for (const l of LESSONS) {
    let u = out.find((x) => x.unit === l.unit);
    if (!u) out.push((u = { unit: l.unit, lessons: [] }));
    u.lessons.push(l);
  }
  return out;
}

export function recordStep(lessonId: string, stepsDone: number): void {
  const cur = lessonProgress.value[lessonId] ?? 0;
  if (stepsDone <= cur) return;
  lessonProgress.value = { ...lessonProgress.value, [lessonId]: stepsDone };
  localStorage.setItem(KEY, JSON.stringify(lessonProgress.value));
  const l = lessonById(lessonId);
  if (supabase && session.value && l && stepsDone >= l.steps.length) {
    void supabase.from('lesson_progress').upsert({ user_id: session.value.user.id, lesson_id: lessonId, completed_at: new Date().toISOString() });
  }
}

/** Merge server progress (signed-in users on a new device). */
export async function syncLessonProgress(): Promise<void> {
  if (!supabase || !session.value) return;
  const { data } = await supabase.from('lesson_progress').select('lesson_id').eq('user_id', session.value.user.id);
  if (!data?.length) return;
  const next = { ...lessonProgress.value };
  for (const r of data as Array<{ lesson_id: string }>) {
    const l = lessonById(r.lesson_id);
    if (l) next[l.id] = l.steps.length;
  }
  lessonProgress.value = next;
  localStorage.setItem(KEY, JSON.stringify(next));
}

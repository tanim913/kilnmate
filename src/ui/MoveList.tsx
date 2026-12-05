import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { ArrowRight, BookOpen, Check, Star } from 'lucide';
import { Icon } from './Icon';
import { game } from '../game/GameController';
import { MOVE_CLASS_META, type MoveClass } from '../review/classify';

/** The drawn icon for a move class, or null when its mark is notation text ("!!", "?"). */
export function classIcon(cls: MoveClass) {
  return cls === 'best' ? Star : cls === 'excellent' || cls === 'good' ? Check : cls === 'book' ? BookOpen : cls === 'forced' ? ArrowRight : null;
}

/** Move-class badge: notation marks are text (they ARE chess notation); the rest are drawn icons. */
export function ClassBadge({ cls, size = 18 }: { cls: MoveClass; size?: number }): JSX.Element {
  const meta = MOVE_CLASS_META[cls];
  const iconNode = classIcon(cls);
  return (
    <span class="class-badge" style={{ background: meta.color, width: `${size}px`, height: `${size}px` }} title={meta.label} aria-label={meta.label}>
      {iconNode ? <Icon node={iconNode} size={Math.round(size * 0.62)} stroke={2.6} /> : <span class="class-mark">{meta.symbol}</span>}
    </span>
  );
}

export function MoveList({ classes, emptyText }: { classes?: Array<MoveClass | undefined>; emptyText?: string }): JSX.Element {
  const snap = game.liveSnapshot.value;
  const current = game.currentPly();
  const listRef = useRef<HTMLOListElement>(null);
  const startsBlack = game.engine.startFen.split(' ')[1] === 'b';
  const startMoveNo = Number(game.engine.startFen.split(' ')[5] || 1);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('.move-cell.is-current');
    el?.scrollIntoView({ block: 'nearest' });
  }, [current, snap.ply]);

  if (!snap.history.length) {
    return <p class="dock-empty">{emptyText ?? 'No moves yet.'}</p>;
  }

  const rows: Array<{ no: number; w?: number; b?: number }> = [];
  snap.history.forEach((rec, i) => {
    const ply = i + 1;
    const offset = startsBlack ? 1 : 0;
    const no = startMoveNo + Math.floor((i + offset) / 2);
    if (rec.color === 'w') rows.push({ no, w: ply });
    else {
      const last = rows[rows.length - 1];
      if (last && last.no === no && last.b === undefined) last.b = ply;
      else rows.push({ no, b: ply });
    }
  });

  const cell = (ply?: number) => {
    if (ply === undefined) return <span class="move-cell is-empty">…</span>;
    const rec = snap.history[ply - 1];
    const cls = classes?.[ply - 1];
    return (
      <button type="button" class={`move-cell${ply === current ? ' is-current' : ''}`} onClick={() => game.navigate(ply)}>
        {cls && <ClassBadge cls={cls} size={15} />}
        <span>{rec.san}</span>
      </button>
    );
  };

  return (
    <ol class="move-list" ref={listRef}>
      {rows.map((r) => (
        <li key={r.no} class="move-row">
          <span class="move-no">{r.no}.</span>
          {cell(r.w)}
          {cell(r.b)}
        </li>
      ))}
    </ol>
  );
}

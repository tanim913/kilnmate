import type { JSX } from 'preact';
import { X } from 'lucide';
import { Icon } from './Icon';
import { Avatar } from './hud';
import { game } from '../game/GameController';
import { END_REASON_LABEL } from '../chess/engine';

export interface ResultAction {
  label: string;
  primary?: boolean;
  run: () => void;
  disabled?: boolean;
}

export function ResultModal({
  onClose,
  actions,
  deltas,
  note,
}: {
  onClose: () => void;
  actions: ResultAction[];
  deltas?: { w?: number; b?: number } | null;
  note?: string;
}): JSX.Element | null {
  const r = game.result.value;
  if (!r) return null;
  const p = game.players.value;
  const you = game.userColor.value;
  let headline: string;
  if (r.reason === 'abort') headline = 'Game aborted';
  else if (!r.winner) headline = 'Draw';
  else if (you) headline = r.winner === you ? 'You won' : 'You lost';
  else headline = `${r.winner === 'w' ? 'White' : 'Black'} won`;
  const sub = r.reason === 'abort' ? 'No moves were played.' : END_REASON_LABEL[r.reason];
  const delta = (c: 'w' | 'b') => {
    const d = deltas?.[c];
    if (d === undefined || d === null) return null;
    return <span class={`delta ${d > 0 ? 'is-up' : d < 0 ? 'is-down' : ''}`}>{d > 0 ? `+${d}` : d}</span>;
  };
  return (
    <div class="result-scrim" role="dialog" aria-modal="true" aria-labelledby="result-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`result-panel${r.winner && you && r.winner === you ? ' is-win' : ''}`}>
        <button type="button" class="util-btn icon-btn result-close" aria-label="Close" onClick={onClose}>
          <Icon node={X} />
        </button>
        <h2 id="result-title" class="result-title">
          {headline}
        </h2>
        <p class="result-sub">{sub}</p>
        <div class="result-players">
          {(['w', 'b'] as const).map((c) => (
            <div key={c} class={`result-player${r.winner === c ? ' is-winner' : ''}`}>
              <Avatar player={p[c]} size={44} />
              <span class="result-name">{p[c].name}</span>
              <span class="mono muted">
                {p[c].rating !== undefined ? Math.round(p[c].rating!) : ''} {delta(c)}
              </span>
            </div>
          ))}
          <span class="result-score mono">{r.winner === 'w' ? '1 – 0' : r.winner === 'b' ? '0 – 1' : r.reason === 'abort' ? '–' : '½ – ½'}</span>
        </div>
        {note && <p class="muted small">{note}</p>}
        <div class="result-actions">
          {actions.map((a) => (
            <button key={a.label} type="button" class={`btn${a.primary ? ' btn-primary' : ''}`} onClick={a.run} disabled={a.disabled}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

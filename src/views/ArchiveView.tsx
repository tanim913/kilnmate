import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Download, Microscope, Search } from 'lucide';
import { Icon } from '../ui/Icon';
import { useStage, LEDGER_WIDTH } from './useStage';
import { listLocalGames, type ArchivedGame } from '../game/archive';
import { href } from '../app/router';
import { supabase } from '../net/supabase';
import { session, userId } from '../net/auth';
import { END_REASON_LABEL, START_FEN, type EndReason } from '../chess/engine';
import { ChessMatchEngine } from '../chess/engine';
import { tcLabel, parseTcId } from '../../shared/timeControl';

interface Row {
  id: string;
  reviewHref: string;
  analysisHref: string;
  date: string;
  white: string;
  black: string;
  result: string;
  reason: string;
  outcome: 'win' | 'loss' | 'draw' | 'none';
  kind: string;
  tc: string;
  moves: number;
  pgn: () => string;
}

function fromLocal(g: ArchivedGame): Row {
  const r = g.result;
  const res = r ? (r.winner === 'w' ? '1–0' : r.winner === 'b' ? '0–1' : '½–½') : '*';
  const outcome = !r || !g.userColor ? 'none' : !r.winner ? 'draw' : r.winner === g.userColor ? 'win' : 'loss';
  const tc = g.tc ? parseTcId(g.tc) : null;
  return {
    id: g.id,
    reviewHref: href(`/review/local/${g.id}`),
    analysisHref: href(`/analysis?game=${g.id}`),
    date: g.date,
    white: g.players.w.name,
    black: g.players.b.name,
    result: res,
    reason: r ? END_REASON_LABEL[r.reason] : '',
    outcome,
    kind: g.kind === 'bot' ? 'bot' : g.kind === 'online' ? 'online' : 'local',
    tc: tc ? tcLabel(tc) : '—',
    moves: Math.ceil(g.moves.length / 2),
    pgn: () => {
      const e = new ChessMatchEngine();
      e.loadMoves(g.startFen || START_FEN, g.moves);
      return e.pgn({ Event: 'Kilnmate game', White: g.players.w.name, Black: g.players.b.name, Result: res.replace('½–½', '1/2-1/2').replace('–', '-'), Date: g.date.slice(0, 10).replace(/-/g, '.') });
    },
  };
}

export function ArchiveView(): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, []);
  const [rows, setRows] = useState<Row[]>(() => listLocalGames().map(fromLocal));
  const [filter, setFilter] = useState<'all' | 'online' | 'bot' | 'local'>('all');
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!supabase || !session.value) return;
    void supabase
      .rpc('my_games', { p_limit: 100 })
      .then(({ data }) => {
        const remote = ((data ?? []) as Array<{ id: string; ended_at: string; white: string; black: string; winner: 'w' | 'b' | null; end_reason: EndReason; white_id: string; initial_s: number; increment_s: number; ply: number; moves: string[]; start_fen: string | null }>).map((g): Row => {
          const me = g.white_id === userId.value ? 'w' : 'b';
          const res = g.winner === 'w' ? '1–0' : g.winner === 'b' ? '0–1' : '½–½';
          return {
            id: `online-${g.id}`,
            reviewHref: href(`/review/online/${g.id}`),
            analysisHref: href(`/review/online/${g.id}`),
            date: g.ended_at,
            white: g.white,
            black: g.black,
            result: res,
            reason: END_REASON_LABEL[g.end_reason] ?? '',
            outcome: !g.winner ? 'draw' : g.winner === me ? 'win' : 'loss',
            kind: 'online',
            tc: tcLabel({ initial: g.initial_s, increment: g.increment_s }),
            moves: Math.ceil(g.ply / 2),
            pgn: () => {
              const e = new ChessMatchEngine();
              e.loadMoves(g.start_fen || START_FEN, g.moves);
              return e.pgn({ White: g.white, Black: g.black, Result: res.replace('½–½', '1/2-1/2').replace('–', '-') });
            },
          };
        });
        const seen = new Set(remote.map((r) => r.id));
        setRows([...remote, ...listLocalGames().map(fromLocal).filter((r) => !seen.has(r.id))].sort((a, b) => b.date.localeCompare(a.date)));
      });
  }, [session.value?.user.id]);

  const shown = rows.filter((r) => (filter === 'all' || r.kind === filter) && (!q || `${r.white} ${r.black}`.toLowerCase().includes(q.toLowerCase())));

  const downloadAll = () => {
    const blob = new Blob([shown.map((r) => r.pgn()).join('\n\n')], { type: 'application/x-chess-pgn' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kilnmate-games.pgn';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section class="ledger" aria-label="My games">
      <header class="ledger-head">
        <h1 class="ledger-title">My games</h1>
        <p class="ledger-lede">{session.value ? 'Online games from your account, plus bot and local games on this device.' : 'Games played on this device. Sign in to keep online games with your account.'}</p>
        <div class="ledger-actions">
          <div class="seg" role="radiogroup" aria-label="Filter">
            {(['all', 'online', 'bot', 'local'] as const).map((f) => (
              <button key={f} type="button" role="radio" aria-checked={filter === f} class={`seg-btn${filter === f ? ' is-active' : ''}`} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'bot' ? 'Bots' : f === 'local' ? 'Pass & play' : 'Online'}
              </button>
            ))}
          </div>
          <label class="search-input">
            <Icon node={Search} size={14} />
            <input type="search" placeholder="Player" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} aria-label="Search by player" />
          </label>
          <button type="button" class="btn btn-small" onClick={downloadAll} disabled={!shown.length}>
            <Icon node={Download} size={14} /> PGN
          </button>
        </div>
      </header>
      {shown.length ? (
        <table class="data-table">
          <thead>
            <tr>
              <th>Players</th>
              <th>Result</th>
              <th class="hide-narrow">Clock</th>
              <th class="hide-narrow num">Moves</th>
              <th class="hide-narrow">Date</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} class={`outcome-${r.outcome}`}>
                <td>
                  <span class="player-pair">
                    <span>
                      <span class="player-swatch is-white" aria-hidden="true" /> {r.white}
                    </span>
                    <span>
                      <span class="player-swatch is-black" aria-hidden="true" /> {r.black}
                    </span>
                  </span>
                </td>
                <td>
                  <span class="mono result-cell">{r.result}</span>
                  <span class="muted small">{r.reason}</span>
                </td>
                <td class="hide-narrow mono">{r.tc}</td>
                <td class="hide-narrow mono num">{r.moves}</td>
                <td class="hide-narrow muted">{new Date(r.date).toLocaleDateString()}</td>
                <td class="row-actions">
                  <a class="btn btn-small" href={r.reviewHref} title="Game review">
                    <Icon node={Microscope} size={14} /> Review
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div class="empty-state">
          <p>No games yet.</p>
          <a class="btn btn-primary" href={href('/play/bot')}>
            Play a bot
          </a>
        </div>
      )}
    </section>
  );
}

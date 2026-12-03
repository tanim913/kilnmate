import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Eye } from 'lucide';
import { Icon } from '../ui/Icon';
import { useStage, LEDGER_WIDTH } from './useStage';
import { listLiveGames, type GameListItem } from '../net/onlineGame';
import { href } from '../app/router';
import { onlineAvailable } from '../net/supabase';
import { tcLabel } from '../../shared/timeControl';
import { OnlineGameView } from './OnlineGameView';
import { showIdleBoard } from '../game/GameController';

function MiniBoard({ fen }: { fen: string | null }): JSX.Element {
  const rows = (fen ?? '8/8/8/8/8/8/8/8').split(' ')[0].split('/');
  const cells: JSX.Element[] = [];
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        for (let k = 0; k < Number(ch); k++, f++) cells.push(<span key={`${r}-${f}`} class={`mini-sq${(r + f) % 2 ? ' is-dark' : ''}`} />);
      } else {
        cells.push(
          <span key={`${r}-${f}`} class={`mini-sq${(r + f) % 2 ? ' is-dark' : ''}`}>
            <span class={`mini-piece ${ch === ch.toUpperCase() ? 'is-white' : 'is-black'}`} />
          </span>,
        );
        f++;
      }
    }
  });
  return <div class="mini-board" aria-hidden="true">{cells}</div>;
}

function GameList(): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, []);
  const [games, setGames] = useState<GameListItem[] | null>(null);
  useEffect(() => {
    showIdleBoard('spectate');
    const load = () => void listLiveGames().then(setGames);
    load();
    const t = window.setInterval(load, 10_000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <section class="ledger" aria-label="Watch">
      <header class="ledger-head">
        <h1 class="ledger-title">Watch</h1>
        <p class="ledger-lede">Live games on Kilnmate, highest rated first.</p>
      </header>
      {!onlineAvailable ? (
        <div class="empty-state">
          <p>Live games appear once online play is connected.</p>
        </div>
      ) : games === null ? (
        <p class="muted">Loading…</p>
      ) : games.length ? (
        <ul class="watch-grid">
          {games.map((g) => (
            <li key={g.id}>
              <a class="watch-card" href={href(`/watch/${g.id}`)}>
                <MiniBoard fen={g.fen} />
                <span class="watch-meta">
                  <span>
                    {g.white} <span class="mono muted">{g.white_rating ? Math.round(g.white_rating) : ''}</span>
                  </span>
                  <span>
                    {g.black} <span class="mono muted">{g.black_rating ? Math.round(g.black_rating) : ''}</span>
                  </span>
                  <span class="muted small mono">
                    {tcLabel({ initial: g.initial_s, increment: g.increment_s })} · move {Math.ceil(g.ply / 2)}
                  </span>
                </span>
                <Icon node={Eye} size={15} class="chev" />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div class="empty-state">
          <p>No games in progress right now.</p>
          <a class="btn btn-primary" href={href('/')}>
            Start one
          </a>
        </div>
      )}
    </section>
  );
}

export function WatchView({ gameId }: { gameId?: string }): JSX.Element {
  return gameId ? <OnlineGameView id={gameId} /> : <GameList />;
}

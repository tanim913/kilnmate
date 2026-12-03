import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Avatar } from '../ui/hud';
import { useStage, LEDGER_WIDTH } from './useStage';
import { supabase } from '../net/supabase';
import { userId } from '../net/auth';
import { href } from '../app/router';

interface Entry {
  rank: number;
  user_id: string;
  username: string;
  avatar_url: string | null;
  rating: number;
  games: number;
}

const CATS = ['blitz', 'bullet', 'rapid', 'daily', 'puzzle'] as const;

export function LeaderboardView(): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, []);
  const [cat, setCat] = useState<(typeof CATS)[number]>('blitz');
  const [rows, setRows] = useState<Entry[] | null>(null);

  useEffect(() => {
    setRows(null);
    if (!supabase) {
      setRows([]);
      return;
    }
    void supabase
      .from('leaderboard')
      .select('*')
      .eq('category', cat)
      .order('rank')
      .limit(100)
      .then(({ data }) => setRows((data ?? []) as Entry[]));
  }, [cat]);

  return (
    <section class="ledger" aria-label="Leaderboard">
      <header class="ledger-head">
        <h1 class="ledger-title">Leaderboard</h1>
        <p class="ledger-lede">Established ratings only (rating deviation under 110). Refreshed every five minutes.</p>
        <div class="seg" role="radiogroup" aria-label="Category">
          {CATS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={cat === c} class={`seg-btn${cat === c ? ' is-active' : ''}`} onClick={() => setCat(c)}>
              {c[0].toUpperCase() + c.slice(1)}
            </button>
          ))}
        </div>
      </header>
      {rows === null ? (
        <p class="muted">Loading…</p>
      ) : rows.length ? (
        <table class="data-table leaderboard">
          <thead>
            <tr>
              <th class="num">#</th>
              <th>Player</th>
              <th class="num">Rating</th>
              <th class="num hide-narrow">Games</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.user_id} class={r.user_id === userId.value ? 'is-me' : ''}>
                <td class={`num mono rank${r.rank <= 3 ? ` rank-${r.rank}` : ''}`}>{r.rank}</td>
                <td>
                  <a class="player-link" href={href(`/profile/${r.username}`)}>
                    <Avatar player={{ name: r.username, avatar: r.avatar_url ?? undefined }} size={26} />
                    {r.username}
                  </a>
                </td>
                <td class="num mono">{Math.round(r.rating)}</td>
                <td class="num mono hide-narrow">{r.games}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div class="empty-state">
          <p>{supabase ? 'Nobody has an established rating here yet. Play rated games to be first.' : 'Leaderboards appear once online play is connected.'}</p>
        </div>
      )}
    </section>
  );
}

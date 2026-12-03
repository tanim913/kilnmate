import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { UserPlus, UserCheck, Flame, Award } from 'lucide';
import { Icon } from '../ui/Icon';
import { Avatar } from '../ui/hud';
import { useStage, LEDGER_WIDTH } from './useStage';
import { supabase } from '../net/supabase';
import { profile as myProfile, session, signInWithGoogle, type RatingRow } from '../net/auth';
import { href } from '../app/router';
import { toast } from '../app/store';
import { END_REASON_LABEL, type EndReason } from '../chess/engine';
import { isProvisional } from '../../shared/glicko2';

interface ProfileData {
  profile: { id: string; username: string; display_name: string | null; avatar_url: string | null; country: string | null; bio: string | null; created_at: string; last_seen: string | null; streak_days: number };
  ratings: RatingRow[];
  history: Array<{ category: string; rating: number; at: string }>;
  recent: Array<{ id: string; white: string; black: string; white_id: string; winner: 'w' | 'b' | null; end_reason: EndReason; ended_at: string; category: string; rated: boolean }>;
  is_friend: boolean;
  friends: number;
  puzzle_best_rush: number | null;
}

const CATS: Array<RatingRow['category']> = ['bullet', 'blitz', 'rapid', 'daily', 'puzzle'];

function RatingChart({ points }: { points: Array<{ rating: number; at: string }> }): JSX.Element {
  if (points.length < 2) return <p class="muted small">Play a few rated games to draw a rating graph.</p>;
  const W = 520;
  const H = 120;
  const min = Math.min(...points.map((p) => p.rating)) - 20;
  const max = Math.max(...points.map((p) => p.rating)) + 20;
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (r: number) => H - ((r - min) / (max - min || 1)) * H;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.rating).toFixed(1)}`).join(' ');
  return (
    <svg class="rating-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Rating from ${Math.round(points[0].rating)} to ${Math.round(points[points.length - 1].rating)}`}>
      <path d={`${d} L${W},${H} L0,${H} Z`} class="rating-chart-area" />
      <path d={d} class="rating-chart-line" />
    </svg>
  );
}

function badges(d: ProfileData): Array<{ label: string; hint: string }> {
  const out: Array<{ label: string; hint: string }> = [];
  const games = d.ratings.filter((r) => r.category !== 'puzzle').reduce((n, r) => n + r.games, 0);
  const wins = d.ratings.filter((r) => r.category !== 'puzzle').reduce((n, r) => n + r.wins, 0);
  const best = Math.max(0, ...d.ratings.filter((r) => r.category !== 'puzzle').map((r) => r.best));
  const puzzle = d.ratings.find((r) => r.category === 'puzzle');
  if (wins >= 1) out.push({ label: 'First fire', hint: 'Won a game' });
  if (games >= 50) out.push({ label: 'Glazed', hint: '50 games played' });
  if (games >= 500) out.push({ label: 'Kiln regular', hint: '500 games played' });
  if (best >= 1500) out.push({ label: 'Celadon', hint: 'Reached 1500' });
  if (best >= 2000) out.push({ label: 'Obsidian', hint: 'Reached 2000' });
  if (puzzle && puzzle.best >= 1800) out.push({ label: 'Pattern eye', hint: 'Puzzle rating 1800' });
  if ((d.puzzle_best_rush ?? 0) >= 25) out.push({ label: 'Rushwater', hint: '25 in Puzzle Rush' });
  if (d.profile.streak_days >= 7) out.push({ label: 'Week of fire', hint: '7-day streak' });
  return out;
}

export function ProfileView({ username }: { username?: string }): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, [username]);
  const [d, setD] = useState<ProfileData | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [cat, setCat] = useState<RatingRow['category']>('blitz');

  const load = async () => {
    if (!supabase || !username) {
      setState('missing');
      return;
    }
    const { data } = await supabase.rpc('get_profile', { p_username: username });
    if (!data) {
      setState('missing');
      return;
    }
    const pd = data as ProfileData;
    setD(pd);
    setState('ready');
    const most = [...pd.ratings].filter((r) => r.category !== 'puzzle').sort((a, b) => b.games - a.games)[0];
    if (most) setCat(most.category);
  };
  useEffect(() => {
    void load();
  }, [username]);

  if (state !== 'ready' || !d) {
    return (
      <section class="ledger">
        <h1 class="ledger-title">{state === 'loading' ? 'Loading…' : 'Player not found'}</h1>
        {state === 'missing' && !session.value && supabase && (
          <button type="button" class="btn btn-primary" onClick={() => void signInWithGoogle()}>
            Sign in
          </button>
        )}
      </section>
    );
  }

  const p = d.profile;
  const isMe = myProfile.value?.id === p.id;
  const onlineNow = p.last_seen && Date.now() - Date.parse(p.last_seen) < 150_000;
  const toggleFriend = async () => {
    if (!session.value) return void signInWithGoogle();
    const { error } = await supabase!.rpc(d.is_friend ? 'remove_friend' : 'add_friend', { p_user: p.id });
    if (error) toast(error.message, 'error');
    else void load();
  };

  return (
    <section class="ledger" aria-label={`${p.username}'s profile`}>
      <header class="profile-head">
        <Avatar player={{ name: p.username, avatar: p.avatar_url ?? undefined }} size={72} />
        <div class="profile-id">
          <h1 class="ledger-title">
            {p.username} {onlineNow && <span class="online-dot" title="Online now" />}
          </h1>
          <p class="muted">
            {p.display_name ? `${p.display_name} · ` : ''}joined {new Date(p.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })} · {d.friends} friends
            {p.streak_days > 1 && (
              <span class="streak">
                {' '}
                · <Icon node={Flame} size={13} /> {p.streak_days}-day streak
              </span>
            )}
          </p>
          {p.bio && <p class="profile-bio">{p.bio}</p>}
        </div>
        {!isMe && (
          <button type="button" class="btn" onClick={() => void toggleFriend()}>
            <Icon node={d.is_friend ? UserCheck : UserPlus} size={15} /> {d.is_friend ? 'Friends' : 'Add friend'}
          </button>
        )}
      </header>

      <div class="rating-tiles">
        {CATS.map((c) => {
          const r = d.ratings.find((x) => x.category === c);
          return (
            <button key={c} type="button" class={`rating-tile${cat === c ? ' is-active' : ''}`} onClick={() => setCat(c)}>
              <span class="rating-cat">{c}</span>
              <span class="mono rating-num">
                {r ? Math.round(r.rating) : '—'}
                {r && isProvisional(r) ? '?' : ''}
              </span>
              <span class="muted small">{r ? `${r.games} ${c === 'puzzle' ? 'solved' : 'games'}` : 'unrated'}</span>
            </button>
          );
        })}
      </div>

      <section class="ledger-section">
        <h2 class="section-label">{cat} rating</h2>
        <RatingChart points={d.history.filter((h) => h.category === cat)} />
        {(() => {
          const r = d.ratings.find((x) => x.category === cat);
          if (!r || cat === 'puzzle') return null;
          const total = r.wins + r.losses + r.draws || 1;
          return (
            <div class="wdl">
              <div class="wdl-bar" aria-hidden="true">
                <span class="is-win" style={{ width: `${(r.wins / total) * 100}%` }} />
                <span class="is-draw" style={{ width: `${(r.draws / total) * 100}%` }} />
                <span class="is-loss" style={{ width: `${(r.losses / total) * 100}%` }} />
              </div>
              <p class="mono small">
                {r.wins} W · {r.draws} D · {r.losses} L · best {Math.round(r.best)}
              </p>
            </div>
          );
        })()}
      </section>

      {badges(d).length > 0 && (
        <section class="ledger-section">
          <h2 class="section-label">Badges</h2>
          <ul class="badge-list">
            {badges(d).map((b) => (
              <li key={b.label} class="badge" title={b.hint}>
                <Icon node={Award} size={15} /> {b.label}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section class="ledger-section">
        <h2 class="section-label">Recent games</h2>
        {d.recent.length ? (
          <table class="data-table">
            <tbody>
              {d.recent.map((g) => {
                const me = g.white_id === p.id ? 'w' : 'b';
                const out = !g.winner ? 'draw' : g.winner === me ? 'win' : 'loss';
                return (
                  <tr key={g.id} class={`outcome-${out}`}>
                    <td>
                      {g.white} – {g.black}
                    </td>
                    <td class="mono">{g.winner === 'w' ? '1–0' : g.winner === 'b' ? '0–1' : '½–½'}</td>
                    <td class="muted small hide-narrow">{END_REASON_LABEL[g.end_reason]}</td>
                    <td class="muted hide-narrow">{g.category}</td>
                    <td class="row-actions">
                      <a class="btn btn-small" href={href(`/review/online/${g.id}`)}>
                        Review
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p class="muted">No finished games yet.</p>
        )}
      </section>
    </section>
  );
}

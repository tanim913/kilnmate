import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Copy, Swords } from 'lucide';
import { Icon } from '../ui/Icon';
import { useStage, DOCK_WIDTH } from './useStage';
import { supabase, onlineAvailable } from '../net/supabase';
import { session, signInWithGoogle, userId } from '../net/auth';
import { ensureUserChannel } from '../net/lobby';
import { navigate } from '../app/router';
import { railContent, toast } from '../app/store';
import { tcLabel } from '../../shared/timeControl';
import { game, showIdleBoard } from '../game/GameController';

interface Challenge {
  code: string;
  creator_id: string;
  creator_name: string;
  creator_rating: number | null;
  initial_s: number;
  increment_s: number;
  days: number | null;
  rated: boolean;
  color: 'w' | 'b' | 'random';
  status: 'open' | 'accepted' | 'cancelled';
  game_id: string | null;
}

export function ChallengeView({ code }: { code?: string }): JSX.Element {
  useStage({ right: DOCK_WIDTH + 24, attract: true, interactive: false }, [code]);
  const [c, setC] = useState<Challenge | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!supabase || !code) {
      setState('missing');
      return;
    }
    const { data } = await supabase.rpc('get_challenge', { p_code: code });
    if (!data) {
      setState('missing');
      return;
    }
    const ch = data as Challenge;
    setC(ch);
    setState('ready');
    if (ch.status === 'accepted' && ch.game_id) navigate(`/game/${ch.game_id}`, { replace: true });
  };

  useEffect(() => {
    if (!game.driver || game.driver.kind !== 'spectate') showIdleBoard('spectate');
    ensureUserChannel();
    void load();
    const t = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(t);
  }, [code, session.value?.user.id]);

  useEffect(() => {
    railContent.value = <span class="notation-empty">Challenge {code}</span>;
  }, [code]);

  const mine = c && c.creator_id === userId.value;
  const link = `${location.origin}${location.pathname}#/challenge/${code}`;

  const accept = async () => {
    if (!session.value) {
      void signInWithGoogle();
      return;
    }
    setBusy(true);
    const { data, error } = await supabase!.rpc('accept_challenge', { p_code: code });
    setBusy(false);
    if (error) toast(error.message, 'error');
    else navigate(`/game/${data as string}`);
  };
  const cancel = async () => {
    await supabase!.rpc('cancel_challenge', { p_code: code });
    navigate('/');
  };

  return (
    <aside class="dock" aria-label="Challenge">
      <div class="dock-body">
        {state === 'loading' && <p class="muted">Loading the challenge…</p>}
        {state === 'missing' && (
          <>
            <h2 class="dock-title">Challenge not found</h2>
            <p class="muted">{onlineAvailable ? 'The link may have expired or been cancelled.' : 'Online play is not configured on this build.'}</p>
            <button type="button" class="btn" onClick={() => navigate('/')}>
              Back to the lobby
            </button>
          </>
        )}
        {state === 'ready' && c && (
          <>
            <h2 class="dock-title">{mine ? 'Waiting for your friend' : `${c.creator_name} challenges you`}</h2>
            <dl class="info-list">
              <dt>Clock</dt>
              <dd class="mono">{c.days ? `${c.days} day per move` : tcLabel({ initial: c.initial_s, increment: c.increment_s })}</dd>
              <dt>Type</dt>
              <dd>{c.rated ? 'Rated' : 'Casual'}</dd>
              <dt>{mine ? 'You play' : `${c.creator_name} plays`}</dt>
              <dd>{c.color === 'random' ? 'Random colour' : c.color === 'w' ? 'White' : 'Black'}</dd>
              {c.creator_rating && (
                <>
                  <dt>Rating</dt>
                  <dd class="mono">{Math.round(c.creator_rating)}</dd>
                </>
              )}
            </dl>
            {mine ? (
              <>
                <div class="copy-row">
                  <code class="mono copy-text">{link}</code>
                  <button type="button" class="util-btn icon-btn" aria-label="Copy link" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast('Link copied'))}>
                    <Icon node={Copy} />
                  </button>
                </div>
                <div class="seek-status" role="status">
                  <span class="seek-pulse" aria-hidden="true" />
                  <span>The game starts when they open the link and accept.</span>
                </div>
                <button type="button" class="btn btn-block" onClick={() => void cancel()}>
                  Cancel challenge
                </button>
              </>
            ) : (
              <button type="button" class="btn btn-primary btn-block btn-tall" onClick={() => void accept()} disabled={busy || c.status !== 'open'}>
                <Icon node={Swords} size={17} /> {session.value ? 'Accept and play' : 'Sign in to accept'}
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

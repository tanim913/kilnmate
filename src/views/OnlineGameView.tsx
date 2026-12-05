import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Flag, Handshake, Undo2, X, Volume2, VolumeX, Send, WifiOff, Share2 } from 'lucide';
import { Icon } from '../ui/Icon';
import { BoardPlayers, CameraCluster, ConfirmMoveBar, NavButtons, PromotionDialog, useBoardKeys } from '../ui/hud';
import { MoveList } from '../ui/MoveList';
import { ResultModal } from '../ui/ResultModal';
import { useStage, DOCK_WIDTH } from './useStage';
import { game } from '../game/GameController';
import { chatMuted, closeOnlineGame, online, onlineActions, openOnlineGame, QUICK_CHAT } from '../net/onlineGame';
import { navigate } from '../app/router';
import { railContent, toast } from '../app/store';
import { session, signInWithGoogle } from '../net/auth';
import { onlineAvailable } from '../net/supabase';
import { tcLabel } from '../../shared/timeControl';
import { loadOpenings, lookupOpening } from '../review/openings';

function Chat(): JSX.Element {
  const s = online.value!;
  const [text, setText] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    listRef.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }, [s.chat.length]);
  const send = (t: string) => {
    onlineActions.sendChat(t);
    setText('');
  };
  return (
    <div class="chat">
      <ol class="chat-list" ref={listRef} aria-live="polite">
        {s.chat.length === 0 && <li class="chat-line is-system">Chat is between the two players. Be kind.</li>}
        {s.chat.map((c, i) => (
          <li key={i} class={`chat-line is-${c.by === 'system' ? 'system' : c.by === s.me ? 'me' : 'them'}`}>
            {c.by !== 'system' && <span class="chat-author">{game.players.value[c.by].name}</span>}
            <span>{c.text}</span>
          </li>
        ))}
      </ol>
      {s.me && (
        <>
          <div class="quick-chat">
            {QUICK_CHAT.map((q) => (
              <button key={q} type="button" class="chip" onClick={() => send(q)}>
                {q}
              </button>
            ))}
          </div>
          <form
            class="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
          >
            <input class="text-input" value={text} maxLength={140} placeholder="Message" onInput={(e) => setText((e.target as HTMLInputElement).value)} aria-label="Chat message" />
            <button type="submit" class="util-btn icon-btn" aria-label="Send" disabled={!text.trim()}>
              <Icon node={Send} />
            </button>
            <button type="button" class="util-btn icon-btn" aria-label={chatMuted.value ? 'Unmute opponent' : 'Mute opponent'} title={chatMuted.value ? 'Unmute opponent' : 'Mute opponent'} onClick={onlineActions.toggleMute}>
              <Icon node={chatMuted.value ? VolumeX : Volume2} />
            </button>
          </form>
        </>
      )}
    </div>
  );
}

function OfferBanner(): JSX.Element | null {
  const s = online.value;
  if (!s?.me || s.row.status !== 'active') return null;
  const them = s.me === 'w' ? 'b' : 'w';
  if (s.row.draw_offer === them) {
    return (
      <div class="offer-banner" role="alert">
        <span>Your opponent offers a draw.</span>
        <button type="button" class="btn btn-small btn-primary" onClick={() => void onlineActions.respondDraw(true)}>
          Accept
        </button>
        <button type="button" class="btn btn-small" onClick={() => void onlineActions.respondDraw(false)}>
          Decline
        </button>
      </div>
    );
  }
  if (s.row.takeback_offer === them) {
    return (
      <div class="offer-banner" role="alert">
        <span>Your opponent asks to take back a move.</span>
        <button type="button" class="btn btn-small btn-primary" onClick={() => void onlineActions.respondTakeback(true)}>
          Allow
        </button>
        <button type="button" class="btn btn-small" onClick={() => void onlineActions.respondTakeback(false)}>
          Decline
        </button>
      </div>
    );
  }
  return null;
}

export function OnlineGameView({ id }: { id?: string }): JSX.Element {
  useStage({ right: DOCK_WIDTH + 24, interactive: true }, [id]);
  useBoardKeys(true);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [tab, setTab] = useState<'moves' | 'chat'>('moves');
  const [showResult, setShowResult] = useState(true);
  const [confirmResign, setConfirmResign] = useState(false);

  useEffect(() => {
    if (!id || !onlineAvailable) {
      setState('missing');
      return;
    }
    setState('loading');
    void openOnlineGame(id).then((ok) => setState(ok ? 'ready' : 'missing'));
    return () => closeOnlineGame();
  }, [id, session.value?.user.id]);

  useEffect(() => {
    if (game.result.value) setShowResult(true);
  }, [game.result.value]);

  // Tournament games: when a game you played ends here, head back to the tournament
  // (standings, next pairing) unless you choose to stay.
  const tid = online.value?.row.tournament_id ?? null;
  const playing = Boolean(online.value?.me);
  const rowActive = online.value?.row.status === 'active';
  const wasActive = useRef(false);
  if (rowActive) wasActive.current = true;
  const endedHere = playing && wasActive.current && !rowActive && Boolean(game.result.value);
  const [returnIn, setReturnIn] = useState<number | null>(null);
  useEffect(() => {
    if (!tid || !endedHere) {
      setReturnIn(null);
      return;
    }
    setReturnIn(8);
    const t = window.setInterval(() => setReturnIn((n) => (n === null ? null : Math.max(0, n - 1))), 1000);
    return () => window.clearInterval(t);
  }, [tid, endedHere]);
  useEffect(() => {
    if (returnIn === 0 && tid) navigate(`/tournament/${tid}`);
  }, [returnIn, tid]);
  useEffect(() => {
    if (!showResult) setReturnIn(null);
  }, [showResult]);
  useEffect(() => {
    wasActive.current = false;
  }, [id]);

  const snap = game.snapshot.value;
  useEffect(() => {
    void loadOpenings().then(() => {
      let name: string | null = null;
      const h = game.engine.getHistory();
      for (let i = Math.min(snap.ply, h.length) - 1; i >= 0 && i >= snap.ply - 24; i--) {
        const o = lookupOpening(h[i].fenAfter);
        if (o) {
          name = `${o.eco} · ${o.name}`;
          break;
        }
      }
      const s = online.value;
      railContent.value = s ? (
        <span class="rail-opening">
          {s.row.rated ? 'Rated' : 'Casual'} · <span class="mono">{s.row.days ? `${s.row.days} day` : tcLabel({ initial: s.row.initial_s, increment: s.row.increment_s })}</span>
          {name ? ` · ${name}` : ''}
        </span>
      ) : null;
    });
  }, [snap.ply, online.value?.gameId]);

  if (state === 'missing') {
    return (
      <aside class="dock" aria-label="Game">
        <div class="dock-body">
          <h2 class="dock-title">Game not found</h2>
          <p class="muted">{onlineAvailable ? 'It may have been aborted, or the link is wrong.' : 'Online play is not configured on this build.'}</p>
          {!session.value && onlineAvailable && (
            <button type="button" class="btn btn-primary" onClick={() => void signInWithGoogle()}>
              Sign in to watch or play
            </button>
          )}
          <button type="button" class="btn" onClick={() => navigate('/')}>
            Back to the lobby
          </button>
        </div>
      </aside>
    );
  }

  const s = online.value;
  const active = s?.row.status === 'active';
  const me = s?.me ?? null;
  const ply = game.liveSnapshot.value.ply;
  const result = game.result.value;
  const deltas = s && s.row.status === 'ended' ? { w: s.row.white_delta ?? undefined, b: s.row.black_delta ?? undefined } : null;

  return (
    <>
      <BoardPlayers />
      <CameraCluster />
      <PromotionDialog />
      <ConfirmMoveBar />
      {s && me && active && !s.opponentOnline && (
        <div class="resume-banner is-warning" role="status">
          <Icon node={WifiOff} size={15} /> Your opponent left the game. If their clock runs out, you win.
        </div>
      )}
      {s?.error && <div class="resume-banner is-warning">{s.error}</div>}
      <aside class="dock" aria-label="Game panel">
        <div class="dock-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'moves'} class={`dock-tab${tab === 'moves' ? ' is-active' : ''}`} onClick={() => setTab('moves')}>
            Moves
          </button>
          <button type="button" role="tab" aria-selected={tab === 'chat'} class={`dock-tab${tab === 'chat' ? ' is-active' : ''}`} onClick={() => setTab('chat')}>
            Chat{s && s.chat.length ? <span class="tab-count mono">{s.chat.length}</span> : null}
          </button>
        </div>
        <OfferBanner />
        <div class="dock-body">{state === 'loading' || !s ? <p class="muted">Joining the game…</p> : tab === 'moves' ? <MoveList emptyText={me ? (me === 'w' ? 'You have White. Your move.' : 'You have Black. White moves first.') : 'Waiting for the first move.'} /> : <Chat />}</div>
        <div class="dock-foot">
          <NavButtons />
          <div class="action-bar">
            {me && active && ply < 2 && !s!.row.tournament_id && (
              <button type="button" class="btn btn-small" onClick={() => void onlineActions.abort()}>
                <Icon node={X} size={14} /> Abort
              </button>
            )}
            {me && active && ply < 2 && s!.row.tournament_id && (
              <button type="button" class="util-btn icon-btn" title="Resign (counts as a loss in this tournament)" aria-label="Resign" onClick={() => setConfirmResign(true)}>
                <Icon node={Flag} />
              </button>
            )}
            {me && active && ply < 2 && s!.row.tournament_id && confirmResign && (
              <span class="confirm-inline">
                <button type="button" class="btn btn-small btn-danger" onClick={() => void onlineActions.resign().then(() => setConfirmResign(false))}>
                  Resign
                </button>
                <button type="button" class="btn btn-small" onClick={() => setConfirmResign(false)}>
                  Keep playing
                </button>
              </span>
            )}
            {me && active && ply >= 2 && (
              <>
                {!s!.row.rated && (
                  <button type="button" class="util-btn icon-btn" title="Ask for a takeback" aria-label="Ask for a takeback" disabled={s!.row.takeback_offer === me} onClick={() => void onlineActions.offerTakeback()}>
                    <Icon node={Undo2} />
                  </button>
                )}
                <button type="button" class="util-btn icon-btn" title="Offer a draw" aria-label="Offer a draw" disabled={s!.row.draw_offer === me} onClick={() => void onlineActions.offerDraw().then((ok) => ok && toast('Draw offered.'))}>
                  <Icon node={Handshake} />
                </button>
                {confirmResign ? (
                  <span class="confirm-inline">
                    <button type="button" class="btn btn-small btn-danger" onClick={() => void onlineActions.resign().then(() => setConfirmResign(false))}>
                      Resign
                    </button>
                    <button type="button" class="btn btn-small" onClick={() => setConfirmResign(false)}>
                      Keep playing
                    </button>
                  </span>
                ) : (
                  <button type="button" class="util-btn icon-btn" title="Resign" aria-label="Resign" onClick={() => setConfirmResign(true)}>
                    <Icon node={Flag} />
                  </button>
                )}
              </>
            )}
            {result && s && (
              <>
                <button type="button" class="btn btn-small" onClick={() => navigate(`/review/online/${s.gameId}`)}>
                  Game review
                </button>
                {s.row.tournament_id && (
                  <button type="button" class="btn btn-small btn-primary" onClick={() => navigate(`/tournament/${s.row.tournament_id}`)}>
                    Back to tournament
                  </button>
                )}
                {me && !s.row.tournament_id && (
                  <button type="button" class="btn btn-small btn-primary" disabled={s.row.rematch_offer === me} onClick={() => void onlineActions.rematch()}>
                    {s.row.rematch_offer && s.row.rematch_offer !== me ? 'Accept rematch' : s.row.rematch_offer === me ? 'Rematch sent' : 'Rematch'}
                  </button>
                )}
              </>
            )}
            <button type="button" class="util-btn icon-btn" title="Copy link" aria-label="Copy game link" onClick={() => void navigator.clipboard?.writeText(location.href).then(() => toast('Link copied'))}>
              <Icon node={Share2} />
            </button>
          </div>
        </div>
      </aside>
      {showResult && result && s && (
        <ResultModal
          onClose={() => setShowResult(false)}
          deltas={deltas}
          note={returnIn !== null ? `Back to the tournament in ${returnIn} s.` : s.row.rated ? undefined : 'Casual game: ratings unchanged.'}
          actions={
            s.row.tournament_id
              ? [
                  { label: 'Back to tournament', primary: true, run: () => navigate(`/tournament/${s.row.tournament_id}`) },
                  { label: 'Game review', run: () => navigate(`/review/online/${s.gameId}`) },
                  ...(returnIn !== null ? [{ label: 'Stay here', run: () => setReturnIn(null) }] : []),
                ]
              : [
                  { label: 'Game review', primary: true, run: () => navigate(`/review/online/${s.gameId}`) },
                  ...(me ? [{ label: s.row.rematch_offer && s.row.rematch_offer !== me ? 'Accept rematch' : 'Rematch', run: () => void onlineActions.rematch(), disabled: s.row.rematch_offer === me }] : []),
                  { label: 'New opponent', run: () => navigate('/') },
                ]
          }
        />
      )}
    </>
  );
}

import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { ChevronLeft, Swords, Layers, RefreshCcw, Check } from 'lucide';
import { Icon } from '../ui/Icon';
import { href, navigate } from '../app/router';
import { toast } from '../app/store';
import { session, signInWithGoogle, ratingFor } from '../net/auth';
import { TC_PRESETS, categoryOf } from '../../shared/timeControl';
import {
  KIND_INFO,
  KIND_LABEL,
  estimateMinutes,
  formatMinutes,
  tournamentTc,
  tournamentsApi,
  type Tournament,
  type TournamentKind,
  type TournamentSettings,
} from '../net/tournaments';

const KINDS: Array<{ kind: TournamentKind; icon: typeof Swords }> = [
  { kind: 'arena', icon: Swords },
  { kind: 'swiss', icon: Layers },
  { kind: 'roundrobin', icon: RefreshCcw },
];
const LIVE_PRESETS = TC_PRESETS.filter((p) => !p.tc.days);
const ARENA_MINUTES = [20, 30, 45, 60, 90, 120];
const SWISS_ROUNDS = [3, 4, 5, 6, 7, 9];
const RR_SIZES = [4, 6, 8, 10, 12, 16];
type StartChoice = 'manual' | '5' | '15' | '60' | 'custom';

function localInputValue(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function suggestedName(kind: TournamentKind, initial: number, increment: number): string {
  const cat = categoryOf({ initial, increment });
  return `${cat[0].toUpperCase()}${cat.slice(1)} ${KIND_LABEL[kind]}`;
}

function numOrNull(v: string): number | null {
  const n = Number(v);
  return v.trim() === '' || !Number.isFinite(n) ? null : Math.round(n);
}

/** Create a tournament, or edit one that has not started (pass `existing`). */
export function TournamentForm({ existing }: { existing?: Tournament }): JSX.Element {
  const editing = Boolean(existing);
  const [kind, setKind] = useState<TournamentKind>(existing?.kind ?? 'arena');
  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [initial, setInitial] = useState(existing?.initial_s ?? 180);
  const [increment, setIncrement] = useState(existing?.increment_s ?? 2);
  const [customTc, setCustomTc] = useState(() => Boolean(existing) && !LIVE_PRESETS.some((p) => p.tc.initial === existing!.initial_s && p.tc.increment === existing!.increment_s));
  const [duration, setDuration] = useState(existing?.duration_min ?? 30);
  const [rounds, setRounds] = useState(existing?.rounds ?? 5);
  const [rrSize, setRrSize] = useState(existing?.kind === 'roundrobin' ? existing.max_players ?? 8 : 8);
  const [start, setStart] = useState<StartChoice>(existing ? (existing.starts_at ? 'custom' : 'manual') : 'manual');
  const [startAt, setStartAt] = useState(() => localInputValue(existing?.starts_at ? new Date(existing.starts_at) : new Date(Date.now() + 30 * 60000)));
  const [visibility, setVisibility] = useState<'public' | 'private'>(existing?.visibility ?? 'public');
  const [rated, setRated] = useState(existing?.rated ?? true);
  const [hostPlays, setHostPlays] = useState(true);
  const [maxPlayers, setMaxPlayers] = useState(existing && existing.kind !== 'roundrobin' && existing.max_players ? String(existing.max_players) : '');
  const [minRating, setMinRating] = useState(existing?.min_rating ? String(existing.min_rating) : '');
  const [maxRating, setMaxRating] = useState(existing?.max_rating ? String(existing.max_rating) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const placeholder = suggestedName(kind, initial, increment);
  const category = categoryOf({ initial, increment });
  const myRating = ratingFor(category as 'bullet' | 'blitz' | 'rapid');

  const settings = useMemo<TournamentSettings>(() => {
    let starts = '';
    if (start === 'custom') starts = new Date(startAt).toISOString();
    else if (start !== 'manual') starts = new Date(Date.now() + Number(start) * 60000).toISOString();
    return {
      name: name.trim() || placeholder,
      description: description.trim(),
      kind,
      initial_s: initial,
      increment_s: increment,
      rated,
      starts_at: starts,
      duration_min: kind === 'arena' ? duration : null,
      rounds: kind === 'swiss' ? rounds : null,
      visibility,
      max_players: kind === 'roundrobin' ? rrSize : numOrNull(maxPlayers),
      min_rating: numOrNull(minRating),
      max_rating: numOrNull(maxRating),
      ...(editing ? {} : { host_plays: hostPlays }),
    };
  }, [kind, name, placeholder, description, initial, increment, rated, start, startAt, duration, rounds, visibility, rrSize, maxPlayers, minRating, maxRating, hostPlays, editing]);

  const minutes = estimateMinutes(settings);
  const startText =
    start === 'manual' ? 'starts when you press Start' : start === 'custom' ? `starts ${new Date(startAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : `starts in ${start === '60' ? '1 hour' : `${start} min`}`;
  const lengthText = kind === 'arena' ? `${duration} min` : kind === 'swiss' ? `${rounds} rounds` : `up to ${rrSize} players, ${rrSize - 1} games each`;

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!session.value) return void signInWithGoogle();
    setBusy(true);
    setError(null);
    try {
      if (existing) {
        await tournamentsApi.update(existing.id, settings);
        toast('Changes saved.', 'success');
        navigate(`/tournament/${existing.id}`);
      } else {
        const id = await tournamentsApi.create(settings);
        navigate(`/tournament/${id}?new=1`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="ledger t-form-ledger" aria-label={editing ? 'Edit tournament' : 'Host a tournament'}>
      <a class="back-link" href={href(existing ? `/tournament/${existing.id}` : '/tournaments')}>
        <Icon node={ChevronLeft} size={14} /> {existing ? existing.name : 'Tournaments'}
      </a>
      <header class="ledger-head">
        <h1 class="ledger-title">{editing ? 'Edit tournament' : 'Host a tournament'}</h1>
        {!editing && <p class="ledger-lede">Free, for any number of players. Share the link, press Start, and Kilnmate pairs every round, keeps the clocks and the standings.</p>}
      </header>

      <form class="t-form" onSubmit={(e) => void submit(e)}>
        <fieldset class="t-fieldset">
          <legend class="field-label">Format</legend>
          <div class="format-cards" role="radiogroup" aria-label="Format">
            {KINDS.map(({ kind: k, icon }) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} class={`format-card${kind === k ? ' is-active' : ''}`} onClick={() => setKind(k)}>
                <span class="format-card-head">
                  <Icon node={icon} size={17} />
                  <span class="format-card-name">{KIND_LABEL[k]}</span>
                  {kind === k && <Icon node={Check} size={15} class="format-card-check" />}
                </span>
                <span class="format-card-line">{KIND_INFO[k].line}</span>
                <span class="format-card-best">{KIND_INFO[k].best}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <div class="t-row">
          <label class="field t-grow">
            <span class="field-label">Name</span>
            <input class="text-input" value={name} placeholder={placeholder} maxLength={60} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
        </div>

        <fieldset class="t-fieldset">
          <legend class="field-label">Clock</legend>
          <div class="tc-grid t-tc-grid">
            {LIVE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                class={`tc-btn${!customTc && initial === p.tc.initial && increment === p.tc.increment ? ' is-active' : ''}`}
                onClick={() => {
                  setCustomTc(false);
                  setInitial(p.tc.initial);
                  setIncrement(p.tc.increment);
                }}
              >
                <span class="mono">{p.label}</span>
                <span class="tc-cat">{categoryOf(p.tc)}</span>
              </button>
            ))}
            <button type="button" class={`tc-btn${customTc ? ' is-active' : ''}`} onClick={() => setCustomTc(true)}>
              <span class="mono">Custom</span>
              <span class="tc-cat">any</span>
            </button>
          </div>
          {customTc && (
            <div class="t-row">
              <label class="field">
                <span class="field-label">Minutes each</span>
                <input class="text-input mono t-num" type="number" min={0.25} max={120} step={0.25} value={initial / 60} onInput={(e) => setInitial(Math.round(Number((e.target as HTMLInputElement).value || 0) * 60))} />
              </label>
              <label class="field">
                <span class="field-label">Seconds added per move</span>
                <input class="text-input mono t-num" type="number" min={0} max={60} value={increment} onInput={(e) => setIncrement(Math.round(Number((e.target as HTMLInputElement).value || 0)))} />
              </label>
            </div>
          )}
        </fieldset>

        <fieldset class="t-fieldset">
          <legend class="field-label">{kind === 'arena' ? 'Length' : kind === 'swiss' ? 'Rounds' : 'Players'}</legend>
          <div class="seg" role="radiogroup">
            {(kind === 'arena' ? ARENA_MINUTES : kind === 'swiss' ? SWISS_ROUNDS : RR_SIZES).map((n) => {
              const active = kind === 'arena' ? duration === n : kind === 'swiss' ? rounds === n : rrSize === n;
              return (
                <button key={n} type="button" role="radio" aria-checked={active} class={`seg-btn${active ? ' is-active' : ''}`} onClick={() => (kind === 'arena' ? setDuration(n) : kind === 'swiss' ? setRounds(n) : setRrSize(n))}>
                  {kind === 'arena' ? formatMinutes(n) : n}
                </button>
              );
            })}
          </div>
          <p class="muted small t-hint">
            {kind === 'arena'
              ? 'Late joiners are welcome until the last minute.'
              : kind === 'swiss'
                ? `Good for up to ${2 ** rounds} players to find a clear winner. Joining closes at the start.`
                : `The most players who can join. Everyone plays everyone; the round count follows the final number of players.`}
          </p>
        </fieldset>

        <fieldset class="t-fieldset">
          <legend class="field-label">Start</legend>
          <div class="seg" role="radiogroup">
            {(
              [
                ['manual', 'When I press Start'],
                ['5', 'In 5 min'],
                ['15', 'In 15 min'],
                ['60', 'In 1 hour'],
                ['custom', 'Pick a time'],
              ] as Array<[StartChoice, string]>
            ).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={start === v} class={`seg-btn${start === v ? ' is-active' : ''}`} onClick={() => setStart(v)}>
                {label}
              </button>
            ))}
          </div>
          {start === 'custom' && <input class="text-input t-datetime" type="datetime-local" value={startAt} min={localInputValue(new Date())} onInput={(e) => setStartAt((e.target as HTMLInputElement).value)} />}
          {start !== 'manual' && <p class="muted small t-hint">Everyone who joined gets a reminder 5 minutes before the start.</p>}
        </fieldset>

        <fieldset class="t-fieldset">
          <legend class="field-label">Who can join</legend>
          <div class="seg" role="radiogroup">
            <button type="button" role="radio" aria-checked={visibility === 'public'} class={`seg-btn${visibility === 'public' ? ' is-active' : ''}`} onClick={() => setVisibility('public')}>
              Anyone: list it publicly
            </button>
            <button type="button" role="radio" aria-checked={visibility === 'private'} class={`seg-btn${visibility === 'private' ? ' is-active' : ''}`} onClick={() => setVisibility('private')}>
              Only people with the link
            </button>
          </div>
          <div class="t-switches">
            <label class="switch">
              <input type="checkbox" checked={rated} onChange={(e) => setRated((e.target as HTMLInputElement).checked)} />
              Rated games
            </label>
            {!editing && (
              <label class="switch">
                <input type="checkbox" checked={hostPlays} onChange={(e) => setHostPlays((e.target as HTMLInputElement).checked)} />
                I'll play too
              </label>
            )}
          </div>
        </fieldset>

        <details class="t-details" open={Boolean(minRating || maxRating || maxPlayers || description)}>
          <summary class="field-label">Description and entry limits (optional)</summary>
          <label class="field">
            <span class="field-label">Description</span>
            <textarea class="text-input t-textarea" rows={3} maxLength={600} value={description} placeholder="Rules, prizes, who it is for…" onInput={(e) => setDescription((e.target as HTMLTextAreaElement).value)} />
          </label>
          <div class="t-row">
            {kind !== 'roundrobin' && (
              <label class="field">
                <span class="field-label">Max players</span>
                <input class="text-input mono t-num" type="number" min={2} max={1000} placeholder="No limit" value={maxPlayers} onInput={(e) => setMaxPlayers((e.target as HTMLInputElement).value)} />
              </label>
            )}
            <label class="field">
              <span class="field-label">Min {category} rating</span>
              <input class="text-input mono t-num" type="number" min={100} max={3500} placeholder="Any" value={minRating} onInput={(e) => setMinRating((e.target as HTMLInputElement).value)} />
            </label>
            <label class="field">
              <span class="field-label">Max {category} rating</span>
              <input class="text-input mono t-num" type="number" min={100} max={3500} placeholder="Any" value={maxRating} onInput={(e) => setMaxRating((e.target as HTMLInputElement).value)} />
            </label>
          </div>
          {myRating && (minRating || maxRating) && <p class="muted small t-hint">Your {category} rating is {Math.round(myRating.rating)}. As the host you can always play.</p>}
        </details>

        <div class="t-submit">
          <p class="t-summary">
            <b>{settings.name}</b>
            <span>
              {KIND_LABEL[kind]} · {lengthText} · <span class="mono">{tournamentTc(settings)}</span> · {rated ? 'rated' : 'casual'} · about {formatMinutes(minutes)} · {startText}
            </span>
          </p>
          {error && (
            <p class="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" class="btn btn-primary btn-tall" disabled={busy}>
            {!session.value ? 'Sign in to host' : busy ? 'Saving…' : editing ? 'Save changes' : 'Create tournament'}
          </button>
        </div>
      </form>
    </section>
  );
}

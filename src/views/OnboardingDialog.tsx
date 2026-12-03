import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { supabase } from '../net/supabase';
import { loadProfile, profile, session } from '../net/auth';
import { toast } from '../app/store';

const LEVELS: Array<{ rating: number; label: string; hint: string }> = [
  { rating: 400, label: 'New to chess', hint: 'I know how the pieces move.' },
  { rating: 800, label: 'Beginner', hint: 'I know the basic rules and a few tricks.' },
  { rating: 1200, label: 'Intermediate', hint: 'I play regularly and know some openings.' },
  { rating: 1600, label: 'Advanced', hint: 'I play in clubs or have a rating already.' },
];

/** First sign-in: choose a username and a starting rating (chess.com-style level picker). */
export function OnboardingDialog(): JSX.Element | null {
  const p = profile.value;
  const [name, setName] = useState('');
  const [level, setLevel] = useState(800);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (p && !p.onboarded) setName(p.username?.startsWith('player_') ? '' : p.username ?? '');
  }, [p?.id]);

  if (!supabase || !session.value || !p || p.onboarded) return null;

  const valid = /^[A-Za-z0-9_]{3,20}$/.test(name);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setErr('');
    const { error } = await supabase!.rpc('complete_onboarding', { p_username: name, p_rating: level });
    setBusy(false);
    if (error) {
      setErr(error.message.includes('taken') || error.code === '23505' ? 'That name is taken.' : error.message);
      return;
    }
    await loadProfile();
    toast(`Welcome, ${name}.`, 'success');
  };

  return (
    <div class="result-scrim" role="dialog" aria-modal="true" aria-labelledby="onboard-title">
      <form class="result-panel onboard-panel" onSubmit={(e) => void submit(e)}>
        <h2 id="onboard-title" class="result-title">
          Pick a name
        </h2>
        <p class="result-sub">This is how other players see you. Letters, numbers and underscores, 3 to 20 characters.</p>
        <label class="field">
          <span class="field-label">Username</span>
          <input class="text-input" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value.trim())} maxLength={20} autoFocus autoComplete="nickname" aria-invalid={Boolean(name) && !valid} />
        </label>
        {err && <p class="form-error">{err}</p>}
        <fieldset class="level-picker">
          <legend class="field-label">Your level</legend>
          {LEVELS.map((l) => (
            <label key={l.rating} class={`level-option${level === l.rating ? ' is-active' : ''}`}>
              <input type="radio" name="level" value={l.rating} checked={level === l.rating} onChange={() => setLevel(l.rating)} />
              <span class="level-label">{l.label}</span>
              <span class="level-hint">{l.hint}</span>
              <span class="mono muted">{l.rating}</span>
            </label>
          ))}
        </fieldset>
        <div class="result-actions">
          <button type="submit" class="btn btn-primary" disabled={!valid || busy}>
            {busy ? 'Saving…' : 'Start playing'}
          </button>
        </div>
      </form>
    </div>
  );
}

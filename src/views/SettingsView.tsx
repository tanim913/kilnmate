import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { settings, updateSettings, DEFAULT_SETTINGS, type Settings } from '../app/settings';
import { bundle, effectiveTheme, themeOverride } from '../app/store';
import { useStage, LEDGER_WIDTH } from './useStage';
import { playSound } from '../audio/sound';
import { deleteAccount, profile, session, signOut } from '../net/auth';
import { href, navigate } from '../app/router';

function Toggle({ k, label, hint }: { k: keyof Settings; label: string; hint?: string }): JSX.Element {
  const v = settings.value[k] as boolean;
  return (
    <label class="setting-row">
      <span class="setting-text">
        <span class="setting-label">{label}</span>
        {hint && <span class="setting-hint">{hint}</span>}
      </span>
      <input type="checkbox" class="toggle" role="switch" checked={v} onChange={(e) => updateSettings({ [k]: (e.target as HTMLInputElement).checked } as Partial<Settings>)} />
    </label>
  );
}

function Choice<K extends keyof Settings>({ k, label, options, hint }: { k: K; label: string; hint?: string; options: Array<[Settings[K], string]> }): JSX.Element {
  const v = settings.value[k];
  return (
    <div class="setting-row">
      <span class="setting-text">
        <span class="setting-label">{label}</span>
        {hint && <span class="setting-hint">{hint}</span>}
      </span>
      <div class="seg" role="radiogroup" aria-label={label}>
        {options.map(([val, text]) => (
          <button key={String(val)} type="button" role="radio" aria-checked={v === val} class={`seg-btn${v === val ? ' is-active' : ''}`} onClick={() => updateSettings({ [k]: val } as Partial<Settings>)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function DeleteAccount(): JSX.Element {
  const [stage, setStage] = useState<'idle' | 'confirm' | 'busy'>('idle');
  return (
    <div class="setting-row delete-account">
      <span class="setting-text">
        <span class="setting-label">Delete account</span>
        <span class="setting-hint">
          {stage === 'idle'
            ? 'Removes your Google sign-in, ratings, puzzle and lesson history and friends. Games you played stay in your opponents’ histories under an anonymous name.'
            : 'This cannot be undone. Any game in progress ends as a loss.'}
        </span>
      </span>
      {stage === 'idle' ? (
        <button type="button" class="btn btn-small" onClick={() => setStage('confirm')}>
          Delete…
        </button>
      ) : (
        <div class="row-gap">
          <button type="button" class="btn btn-small" disabled={stage === 'busy'} onClick={() => setStage('idle')}>
            Keep account
          </button>
          <button
            type="button"
            class="btn btn-small btn-danger"
            disabled={stage === 'busy'}
            onClick={async () => {
              setStage('busy');
              if (await deleteAccount()) navigate('/');
              else setStage('confirm');
            }}
          >
            {stage === 'busy' ? 'Deleting…' : 'Delete for good'}
          </button>
        </div>
      )}
    </div>
  );
}

export function SettingsView(): JSX.Element {
  useStage({ left: LEDGER_WIDTH(), background: true, attract: true, interactive: false }, []);
  useEffect(() => {
    themeOverride.value = null;
  }, []);
  const s = settings.value;
  const b = bundle.value;
  return (
    <section class="ledger" aria-label="Settings">
      <header class="ledger-head">
        <h1 class="ledger-title">Settings</h1>
        <p class="ledger-lede">Saved on this device{session.value ? ' and to your account' : ''}. Changes apply to the board behind this panel right away.</p>
      </header>

      <section class="ledger-section">
        <h2 class="section-label">Atmosphere</h2>
        <div class="theme-grid">
          {b?.themes.map((t) => (
            <button key={t.id} type="button" class={`theme-card${effectiveTheme.value?.id === t.id ? ' is-active' : ''}`} onClick={() => updateSettings({ themeId: t.id })} style={{ '--swatch-a': t.lightSquare, '--swatch-b': t.darkSquare, '--swatch-accent': t.accentColor } as Record<string, string>}>
              <span class="theme-swatch" aria-hidden="true" />
              <span class="theme-name">{t.name}</span>
              <span class="theme-meta">{t.timeLabel}</span>
            </button>
          ))}
        </div>
        <div class="setting-row">
          <span class="setting-text">
            <span class="setting-label">Water and glaze shader</span>
          </span>
          <select class="select-input" value={s.shaderId} onChange={(e) => updateSettings({ shaderId: (e.target as HTMLSelectElement).value })}>
            {b?.shaderPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section class="ledger-section">
        <h2 class="section-label">Board</h2>
        <Toggle k="showLegal" label="Show legal moves" />
        <Toggle k="showCoords" label="Coordinates" />
        <Toggle k="showEvalBar" label="Evaluation bar in analysis" />
        <Choice
          k="animationSpeed"
          label="Piece animation"
          options={[
            [1.6, 'Fast'],
            [1, 'Normal'],
            [0.7, 'Slow'],
          ]}
        />
        <Choice
          k="cameraPreset"
          label="Camera"
          hint="Player looks straight down the board from your side. Flat is top-down, closest to a 2D board."
          options={[
            ['player', 'Player'],
            ['studio', 'Studio'],
            ['top', 'Top'],
            ['low', 'Low'],
            ['flat', 'Flat'],
          ]}
        />
        <Toggle k="cameraLocked" label="Lock camera" hint="Holds the chosen view, or the one you locked from the board: no dragging or zooming until you unlock." />
        <Toggle k="autoOrient" label="Turn the board to my side" />
      </section>

      <section class="ledger-section">
        <h2 class="section-label">Play</h2>
        <Toggle k="premoves" label="Premoves" hint="Queue moves while your opponent thinks, several in a row. Right click or Esc cancels them." />
        <Toggle k="autoQueen" label="Always promote to a queen" />
        <Toggle k="confirmMoves" label="Confirm moves in online games" hint="Each move waits for a tick before it is sent." />
      </section>

      <section class="ledger-section">
        <h2 class="section-label">Sound and feel</h2>
        <Toggle k="sound" label="Sound" />
        <div class="setting-row">
          <span class="setting-text">
            <span class="setting-label">Volume</span>
          </span>
          <input
            type="range"
            class="range-input"
            min={0}
            max={1}
            step={0.05}
            value={s.volume}
            disabled={!s.sound}
            onChange={(e) => {
              updateSettings({ volume: Number((e.target as HTMLInputElement).value) });
              playSound('move');
            }}
            aria-label="Volume"
          />
        </div>
        <Toggle k="haptics" label="Vibration on captures and checks" hint="Phones only." />
      </section>

      <section class="ledger-section">
        <h2 class="section-label">Graphics</h2>
        <Choice
          k="quality"
          label="Quality"
          hint="Auto lowers resolution and effects if frames drop."
          options={[
            ['auto', 'Auto'],
            ['high', 'High'],
            ['medium', 'Medium'],
            ['low', 'Low'],
          ]}
        />
        <Toggle k="perfOverlay" label="Show frame rate" />
      </section>

      <section class="ledger-section">
        <h2 class="section-label">Account</h2>
        {session.value ? (
          <div class="setting-row">
            <span class="setting-text">
              <span class="setting-label">Signed in as {profile.value?.username ?? '…'}</span>
              <span class="setting-hint">{session.value.user.email}</span>
            </span>
            <div class="row-gap">
              <a class="btn btn-small" href={href(`/profile/${profile.value?.username ?? ''}`)}>
                Profile
              </a>
              <button type="button" class="btn btn-small" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        ) : (
          <p class="muted">Not signed in. Ratings and games stay on this device until you sign in.</p>
        )}
        {session.value && <DeleteAccount />}
        <button type="button" class="btn btn-quiet" onClick={() => updateSettings({ ...DEFAULT_SETTINGS, themeId: s.themeId })}>
          Reset settings to defaults
        </button>
        <p class="muted legal-links">
          <a href="/privacy.html">Privacy</a> · <a href="/terms.html">Terms</a>
        </p>
      </section>
    </section>
  );
}

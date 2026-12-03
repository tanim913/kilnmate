import { settings } from '../app/settings';

/**
 * Synthesized ceramic sound set (WebAudio): no audio files, nothing to license.
 * A glazed piece on slate is a short filtered noise transient plus a damped resonant "ting".
 */
export type SoundName =
  | 'move'
  | 'capture'
  | 'check'
  | 'castle'
  | 'promote'
  | 'start'
  | 'end'
  | 'lowtime'
  | 'illegal'
  | 'premove'
  | 'notify'
  | 'correct'
  | 'wrong';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let unlocked = false;

function ensure(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

// Browsers only allow audio after a gesture; unlock on the first one.
if (typeof window !== 'undefined') {
  const unlock = () => {
    unlocked = true;
    ensure();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

function tap(at: number, freq: number, gain: number, decay = 0.09, noiseAmt = 1): void {
  if (!ctx || !master || !noiseBuf) return;
  // transient
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq * 1.6;
  bp.Q.value = 1.2;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(gain * 0.9 * noiseAmt, at);
  ng.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  src.connect(bp).connect(ng).connect(master);
  src.start(at);
  src.stop(at + 0.08);
  // body resonance
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, at);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.94, at + decay);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.0001, at);
  og.gain.exponentialRampToValueAtTime(gain * 0.5, at + 0.004);
  og.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  osc.connect(og).connect(master);
  osc.start(at);
  osc.stop(at + decay + 0.02);
  // low thump of the board
  const th = ctx.createOscillator();
  th.type = 'sine';
  th.frequency.setValueAtTime(140, at);
  th.frequency.exponentialRampToValueAtTime(70, at + 0.06);
  const tg = ctx.createGain();
  tg.gain.setValueAtTime(gain * 0.55, at);
  tg.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
  th.connect(tg).connect(master);
  th.start(at);
  th.stop(at + 0.08);
}

function chime(at: number, freqs: number[], gain: number, len = 0.6, spacing = 0.07): void {
  if (!ctx || !master) return;
  freqs.forEach((f, i) => {
    const t = at + i * spacing;
    const osc = ctx!.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = f;
    const g = ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    osc.connect(g).connect(master!);
    osc.start(t);
    osc.stop(t + len + 0.05);
  });
}

export function playSound(name: SoundName): void {
  const s = settings.value;
  if (!s.sound || !unlocked) return;
  const c = ensure();
  if (!c || !master) return;
  master.gain.value = s.volume;
  const now = c.currentTime + 0.005;
  switch (name) {
    case 'move':
      tap(now, 1850 + Math.random() * 200, 0.55);
      break;
    case 'premove':
      tap(now, 2600, 0.25, 0.05, 0.6);
      break;
    case 'capture':
      tap(now, 1500, 0.6, 0.12);
      tap(now + 0.045, 2300, 0.45, 0.08);
      break;
    case 'castle':
      tap(now, 1750, 0.5);
      tap(now + 0.11, 1950, 0.5);
      break;
    case 'check':
      tap(now, 1900, 0.5);
      chime(now + 0.03, [1320], 0.12, 0.35);
      break;
    case 'promote':
      tap(now, 1850, 0.5);
      chime(now + 0.04, [880, 1175, 1568], 0.08, 0.5, 0.06);
      break;
    case 'start':
      chime(now, [523, 659, 784], 0.07, 0.8, 0.09);
      break;
    case 'end':
      chime(now, [784, 659, 523, 392], 0.07, 1.0, 0.12);
      break;
    case 'lowtime':
      tap(now, 3200, 0.18, 0.03, 0.4);
      break;
    case 'illegal':
      tap(now, 420, 0.35, 0.12, 0.3);
      break;
    case 'notify':
      chime(now, [988, 1319], 0.08, 0.45, 0.08);
      break;
    case 'correct':
      chime(now, [784, 988, 1175], 0.08, 0.5, 0.06);
      break;
    case 'wrong':
      chime(now, [392, 330], 0.08, 0.45, 0.1);
      break;
  }
}

export function haptic(pattern: number | number[]): void {
  if (!settings.value.haptics) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}

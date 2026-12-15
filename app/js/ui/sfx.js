// Synthesized UI sound effects via the Web Audio API: pre-rendered short
// buffers for low-latency remote navigation, with no external audio files to
// decode. Stays silent while Samsung AVPlay is active so it never fights video
// for audio focus.
import { pref } from '../util/prefs.js';

const LEVELS = { quiet: 0.45, normal: 1, loud: 1.8 };
const MOVE_MIN_MS = 65; // throttle held direction keys so rapid scrolling doesn't buzz
const CUES = {
  move: ['sine', 520, 280, 0.022, 0.07],
  select: ['sine', 660, 880, 0.032, 0.11],
  back: ['sine', 420, 240, 0.045, 0.09],
  menu: ['triangle', 300, 180, 0.045, 0.09],
  boundary: ['sine', 160, 95, 0.035, 0.07],
};

let ctx = null;
let unavailable = false;
let avplayActive = false;
let buffers = null;
let lastMoveAt = 0;

// Updated by platform/player.js so keypresses never poll webapis.avplay.getState().
export function setAvplayActive(on) {
  avplayActive = !!on;
  if (avplayActive && ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
}

// Pre-render each cue once into a short AudioBuffer so playback is a single
// buffer source start with no per-press oscillator/envelope graph setup.
function renderCue(c, type, f0, f1, dur, gain) {
  const rate = c.sampleRate;
  const len = Math.ceil((dur + 0.005) * rate);
  const buf = c.createBuffer(1, len, rate);
  const data = buf.getChannelData(0);
  const ratio = f1 / f0;
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    if (t > dur) break;
    const freq = f1 !== f0 ? f0 * Math.pow(ratio, t / dur) : f0;
    phase += (2 * Math.PI * freq) / rate;
    const wave = type === 'triangle'
      ? (2 / Math.PI) * Math.asin(Math.sin(phase))
      : Math.sin(phase);
    const env = t < 0.003
      ? 0.0001 + (gain - 0.0001) * (t / 0.003)
      : gain * Math.pow(0.0001 / gain, (t - 0.003) / Math.max(0.001, dur - 0.003));
    data[i] = wave * env;
  }
  return buf;
}

function initContext() {
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) { unavailable = true; return null; }
  try {
    ctx = new Ctor({ latencyHint: 'interactive' });
  } catch (e) {
    try { ctx = new Ctor(); } catch (e2) { unavailable = true; return null; }
  }
  buffers = {};
  for (const k of Object.keys(CUES)) {
    const [type, f0, f1, dur, gain] = CUES[k];
    buffers[k] = renderCue(ctx, type, f0, f1, dur, gain);
  }
  // Keep the TV's audio sink awake while navigating so short cues don't pay
  // driver wake-up latency after a pause; suspended on hide or AVPlay open.
  const keepAlive = ctx.createBufferSource();
  keepAlive.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
  keepAlive.loop = true;
  const zero = ctx.createGain();
  zero.gain.value = 0;
  keepAlive.connect(zero);
  zero.connect(ctx.destination);
  keepAlive.start(0);
  return ctx;
}

function context() {
  if (unavailable) return null;
  if (!ctx && !initContext()) return null;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// kind: 'move', 'select', 'back', 'menu' or 'boundary'.
export function playSfx(kind) {
  const mode = pref('uiSoundsMode');
  if (mode === 'none' || document.hidden || avplayActive) return;
  if (mode === 'confirm' && (kind === 'move' || kind === 'boundary')) return;
  const scale = LEVELS[pref('uiSounds')] || LEVELS.normal;
  if (kind === 'move' || kind === 'boundary') {
    const now = performance.now();
    if (now - lastMoveAt < MOVE_MIN_MS) return;
    lastMoveAt = now;
  }
  const c = context();
  if (!c || !buffers || !buffers[kind]) return;
  const src = c.createBufferSource();
  const g = c.createGain();
  src.buffer = buffers[kind];
  g.gain.value = scale;
  src.connect(g);
  g.connect(c.destination);
  src.start(0);
}

let noiseBuf = null;
function noiseBuffer(c) {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, Math.floor(c.sampleRate * 1.2), c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

// The startup sound, laid over the splash (see #splash in css/app.css):
//   0.02s  the shooting star: a soft whoosh rising across its 0.29s pass
//   0.06s  falling sparks: a sparse, quiet crackle that thins out
//   0.40s  the J lands: a warm low thud, then a soft wooden pluck for each letter
//   1.15s  the gold shine: a high ding as the shine starts, with an air swish
//          rising as the band crosses
// Everything runs through a warm low-pass so nothing gets tinny or harsh.
// Respects the UI sounds setting.
export function playStartupChime() {
  if (pref('uiSoundsMode') === 'none' || document.hidden || avplayActive) return;
  const scale = LEVELS[pref('uiSounds')] || LEVELS.normal;
  const c = context();
  if (!c) return;
  const now = c.currentTime;
  // Warm master: rolls off the top so the sound reads round, not bright and thin.
  const warm = c.createBiquadFilter();
  warm.type = 'lowpass';
  warm.frequency.value = 5200;
  warm.Q.value = 0.4;
  const out = c.createGain();
  out.gain.value = scale;
  warm.connect(out);
  out.connect(c.destination);
  const env = (g, t, peak, attack, dur) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  };
  // Band-passed noise whose centre slides from f0 to f1. Wide Q, so it's a soft air-rush.
  const sweep = (t, dur, f0, f1, peak, q) => {
    const src = c.createBufferSource();
    src.buffer = noiseBuffer(c);
    src.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    env(g, t, peak, dur * 0.5, dur);
    src.connect(bp); bp.connect(g); g.connect(warm);
    src.start(t, Math.random() * 0.6);
    src.stop(t + dur + 0.05);
  };
  // A sine that drops in pitch: a body-first thud.
  const thud = (t, f0, f1, dur, peak) => {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, peak, 0.008, dur);
    osc.connect(g); g.connect(warm);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  };
  // A struck ding: one clean bell tone with a sharp strike and a long, soft ring.
  // A detuned twin on the fundamental gives a slow shimmer; a quick high partial
  // dies in the first moments so the strike has bite without ringing thin.
  const ding = (t, freq, peak) => {
    [[1, 1, 1.1], [1.004, 0.6, 1.1], [2.4, 0.16, 0.35]].forEach(p => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.frequency.setValueAtTime(freq * p[0], t);
      env(g, t, peak * p[1], 0.002, p[2]);
      osc.connect(g); g.connect(warm);
      osc.start(t);
      osc.stop(t + p[2] + 0.02);
    });
  };
  // A soft wooden pluck, for the letters: a round sine with its octave above, a
  // short settle down into pitch (the knock), and a quick, dry decay. Rounder and
  // lower than the ding, with no shimmer.
  const pluck = (t, freq, peak) => {
    [[1, 1, 0.26], [2, 0.26, 0.1]].forEach(p => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.frequency.setValueAtTime(freq * p[0] * 1.03, t);
      osc.frequency.exponentialRampToValueAtTime(freq * p[0], t + 0.03);
      env(g, t, peak * p[1], 0.004, p[2]);
      osc.connect(g); g.connect(warm);
      osc.start(t);
      osc.stop(t + p[2] + 0.02);
    });
  };
  // A few soft noise specks at random moments, most of them early and quiet.
  const crackle = (t, span, count, peak) => {
    const rate = c.sampleRate;
    const buf = c.createBuffer(1, Math.floor((span + 0.05) * rate), rate);
    const d = buf.getChannelData(0);
    for (let n = 0; n < count; n++) {
      const i0 = Math.floor(Math.pow(Math.random(), 1.7) * span * rate);
      const len = Math.floor((0.004 + Math.random() * 0.006) * rate);
      const a = 0.3 + Math.random() * 0.5;
      for (let k = 0; k < len && i0 + k < d.length; k++) d[i0 + k] += (Math.random() * 2 - 1) * a * Math.pow(1 - k / len, 3);
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    const band = c.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 3200;
    band.Q.value = 0.9;
    const g = c.createGain();
    g.gain.value = peak;
    src.connect(band); band.connect(g); g.connect(warm);
    src.start(t);
  };

  sweep(now + 0.02, 0.34, 260, 2600, 0.07, 0.9);
  crackle(now + 0.06, 0.95, 26, 0.035);
  thud(now + 0.40, 120, 46, 0.7, 0.2);
  // One wooden pluck per letter: D E F# A B D, climbing from D4.
  [[0.40, 293.7], [0.52, 329.6], [0.585, 370], [0.65, 440], [0.715, 493.9], [0.78, 587.3]]
    .forEach(p => pluck(now + p[0], p[1], 0.075));
  // The shine crosses J-FLIX from 1.15s to about 1.67s: the sound rises with it.
  sweep(now + 1.15, 0.52, 700, 5000, 0.045, 1.4);
  sweep(now + 1.19, 0.48, 2800, 5000, 0.018, 3.5);
  ding(now + 1.15, 587.3, 0.07); // D5: one octave below the previous D6
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
});

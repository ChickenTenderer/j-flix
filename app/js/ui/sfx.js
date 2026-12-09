// Synthesized UI sound effects via the Web Audio API: pre-rendered short
// buffers for low-latency remote navigation, with no external audio files to
// decode. Stays silent while Samsung AVPlay is active so it never fights video
// for audio focus.
import { pref } from '../util/prefs.js';

const LEVELS = { off: 0, quiet: 0.45, normal: 1, loud: 1.8 };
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
  const scale = LEVELS[pref('uiSounds')];
  if (!scale || document.hidden || avplayActive) return;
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

document.addEventListener('visibilitychange', () => {
  if (document.hidden && ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
});

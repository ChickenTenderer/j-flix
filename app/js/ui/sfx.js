// Synthesized UI sound effects via the Web Audio API: zero-latency ticks and
// clicks for remote navigation, with no external audio files to decode. Stays
// silent while Samsung AVPlay is active so it never fights video for audio focus.
import { pref } from '../util/prefs.js';

const LEVELS = { off: 0, quiet: 0.45, normal: 1, loud: 1.8 };
const MOVE_MIN_MS = 65; // throttle held direction keys so rapid scrolling doesn't buzz

let ctx = null;
let unavailable = false;
let lastMoveAt = 0;

function isAvplayActive() {
  if (typeof webapis === 'undefined' || !webapis.avplay) return false;
  try {
    const st = webapis.avplay.getState();
    return st && st !== 'NONE' && st !== 'IDLE';
  } catch (e) {
    return false;
  }
}

function context() {
  if (unavailable) return null;
  if (!ctx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) { unavailable = true; return null; }
    try { ctx = new Ctor(); } catch (e) { unavailable = true; return null; }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(c, type, f0, f1, dur, gain) {
  const now = c.currentTime;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, now);
  if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.linearRampToValueAtTime(gain, now + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(g);
  g.connect(c.destination);
  osc.start(now);
  osc.stop(now + dur + 0.005);
}

// kind: 'move', 'select', 'back', 'menu' or 'boundary'.
export function playSfx(kind) {
  const scale = LEVELS[pref('uiSounds')];
  if (!scale || document.hidden || isAvplayActive()) return;
  if (kind === 'move' || kind === 'boundary') {
    const now = performance.now();
    if (now - lastMoveAt < MOVE_MIN_MS) return;
    lastMoveAt = now;
  }
  const c = context();
  if (!c) return;
  switch (kind) {
    case 'move': tone(c, 'sine', 520, 280, 0.022, 0.07 * scale); break;
    case 'select': tone(c, 'sine', 660, 880, 0.032, 0.11 * scale); break;
    case 'back': tone(c, 'sine', 420, 240, 0.045, 0.09 * scale); break;
    case 'menu': tone(c, 'triangle', 300, 180, 0.045, 0.09 * scale); break;
    case 'boundary': tone(c, 'sine', 160, 95, 0.035, 0.07 * scale); break;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
});

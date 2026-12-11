// Remote input. Navigation keys are applied at most once per animation frame
// (extra presses of the same key in one frame collapse), so holding a direction
// can never queue up work and the UI stops the instant the key is released.
// A press that comes after a quiet frame runs at once, so its sound (ui/sfx.js)
// starts on the keypress rather than at the next frame.
// While a key is held, <html> gets .fast which shortens transitions.
import { actionFor } from './platform/tizen.js';

const NAV = { left: 1, right: 1, up: 1, down: 1 };
const LONG_MS = 600; // holding OK this long is 'menu' instead of 'enter'

let handler = null;
let pending = null;
let scheduled = false;
let fastTimer = 0;
let lastNavAt = 0;
let lastRun = 0; // when the last navigation key was applied
let enterTimer = 0;
let enterDown = false;
let enterDownListener = null;
export function onEnterDown(fn) { enterDownListener = fn; }
// An arrow held down: since when (holdJump()).
let holdAction = null;
let holdStart = 0;
const JUMP_AFTER_MS = 1200;
const root = document.documentElement;

export const stats = { keyAt: 0, latency: 0 };

export function setHandler(fn) {
  handler = fn;
}

function setFast(on) {
  if (root.classList.contains('fast') !== on) root.classList.toggle('fast', on);
}

function runPending() {
  const action = pending;
  pending = null;
  lastRun = performance.now();
  if (action && handler) handler(action);
}

function flush() {
  if (!scheduled) return;
  scheduled = false;
  runPending();
}

document.addEventListener('keydown', e => {
  const action = actionFor(e);
  if (!action) return;
  // Let text inputs (search) handle their own keys except navigation out.
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' && action !== 'back' && action !== 'down' && action !== 'up' && action !== 'enter') return;
  // Backspace (the on-screen keyboard's delete key too) deletes text there;
  // the remote's Return key (10009) still goes back.
  if (tag === 'INPUT' && e.keyCode === 8) return;
  e.preventDefault();
  stats.keyAt = performance.now();

  if (NAV[action]) {
    const now = performance.now();
    const held = e.repeat || now - lastNavAt < 140;
    lastNavAt = now;
    if (!held || action !== holdAction) { holdAction = action; holdStart = now; }
    if (held) {
      setFast(true);
      clearTimeout(fastTimer);
      fastTimer = setTimeout(() => setFast(false), 220);
    }
    pending = action;
    // No frame is pending and the last one was a while ago: apply it now.
    if (!scheduled && now - lastRun >= 16) { runPending(); return; }
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(flush);
      // rAF pauses when the page is occluded; never let input stall on it.
      setTimeout(flush, 50);
    }
    return;
  }
  if (action === 'enter' && tag !== 'INPUT') {
    // OK fires on release, or as 'menu' once held long enough.
    if (e.repeat || enterDown) return;
    enterDown = true;
    if (enterDownListener) enterDownListener();
    enterTimer = setTimeout(() => {
      enterTimer = 0;
      if (handler) handler('menu');
    }, LONG_MS);
    return;
  }
  if (handler) handler(action);
}, true);

// Feed an action through the same path as a real key press (dev remote).
export function inject(action) {
  stats.keyAt = performance.now();
  if (NAV[action]) {
    pending = action;
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(flush);
      setTimeout(flush, 50);
    }
    return;
  }
  if (handler) handler(action);
}

// How many items a held arrow moves at a time: 1, then JUMP once it has
// been held a while (rows and grids go faster through long lists).
export function holdJump(jump) {
  return holdAction && performance.now() - holdStart > JUMP_AFTER_MS ? jump : 1;
}

document.addEventListener('keyup', e => {
  holdAction = null;
  if (enterDown && actionFor(e) === 'enter') {
    enterDown = false;
    if (enterTimer) {
      clearTimeout(enterTimer);
      enterTimer = 0;
      if (handler) handler('enter');
    }
  }
  clearTimeout(fastTimer);
  fastTimer = setTimeout(() => setFast(false), 60);
});

export function isFast() {
  return root.classList.contains('fast');
}

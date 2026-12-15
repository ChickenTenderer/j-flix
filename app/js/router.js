// Screen stack. Screens below the top stay in the DOM but hidden, so going
// back is instant and keeps its scroll/focus state.
//
// A screen is { el, onKey(action) -> bool?, onShow?(), onHide?(), destroy?() }.
import { setHandler, onNavDown } from './input.js';
import { exitApp } from './platform/tizen.js';
import { playSfx } from './ui/sfx.js';

const NAV = { left: 1, right: 1, up: 1, down: 1 };

const stack = [];
let root = null;
let globalKey = null;
let keyGuard = null; // sees every key first (the screensaver swallows its wake-up key)
let modal = null; // e.g. an item menu over the current screen; gets every key
let revealHook = null;
const pushes = {}; // screen name → times pushed

export function setKeyGuard(fn) {
  keyGuard = fn;
}

export function onReveal(fn) {
  revealHook = fn;
}

export function init(container, onGlobalKey) {
  root = container;
  globalKey = onGlobalKey;
  // Fire navigation clicks on keydown (before the rAF deferral) to shave off
  // 16–50ms of audio latency while keeping the visual move on-frame.
  onNavDown(() => {
    const top = stack[stack.length - 1];
    if (top && top.name === 'player') return;
    playSfx('move');
  });
  setHandler(action => {
    if (keyGuard && keyGuard(action)) return;
    const top = stack[stack.length - 1];
    const silent = top && top.name === 'player';
    if (!silent && !NAV[action]) {
      if (action === 'enter') playSfx('select');
      else if (action === 'back') playSfx('back');
      else if (action === 'menu') playSfx('menu');
    }
    if (modal) {
      modal.onKey(action);
      return;
    }
    const used = (top && top.onKey && top.onKey(action) === true) || (globalKey && globalKey(action) === true);
    if (used) return;
    if (action === 'back') back();
  });
}

function hide(screen) {
  screen.el.classList.add('hidden');
  if (screen.onHide) screen.onHide();
}

function reveal(screen) {
  screen.el.classList.remove('hidden');
  if (screen.onShow) screen.onShow();
  if (revealHook) revealHook(screen);
}

export function push(screen) {
  const top = stack[stack.length - 1];
  if (top) hide(top);
  stack.push(screen);
  pushes[screen.name] = (pushes[screen.name] || 0) + 1;
  root.appendChild(screen.el);
  reveal(screen);
}

export function replace(screen) {
  const top = stack.pop();
  if (top) destroy(top);
  push(screen);
}

// Clear everything and start over from one screen (sign in/out, server switch).
export function reset(screen) {
  while (stack.length) destroy(stack.pop());
  push(screen);
}

function destroy(screen) {
  if (screen.onHide) screen.onHide();
  if (screen.destroy) screen.destroy();
  if (screen.el.parentNode) screen.el.parentNode.removeChild(screen.el);
}

export function back() {
  if (stack.length <= 1) {
    exitApp();
    return;
  }
  destroy(stack.pop());
  reveal(stack[stack.length - 1]);
}

// Back to the first screen (Home), dropping everything above it.
export function home() {
  if (stack.length <= 1) return;
  while (stack.length > 1) destroy(stack.pop());
  reveal(stack[0]);
}

export function setModal(m) {
  modal = m;
}

export function hasModal() {
  return !!modal;
}

// The screen under the top one (what Back returns to).
export function below() {
  return stack[stack.length - 2] || null;
}

// How many times a screen with this name has been pushed (replace included),
// e.g. whether the player ran while a page was hidden.
export function pushCount(name) {
  return pushes[name] || 0;
}

// How many screens are open (Home is 1).
export function depth() {
  return stack.length;
}

export function top() {
  return stack[stack.length - 1];
}

// Parental controls: rating checks and code entry (numerical keypad, remote
// button sequence, or text password, each up to 8 values).
import { h, setText, toggleClass } from '../util/dom.js';
import { pref } from '../util/prefs.js';
import * as router from '../router.js';
import { showPrompt } from './menu.js';

export const PARENTAL_MAX = 8;

export const PARENTAL_TYPES = {
  pin: 'Numerical',
  buttons: 'Remote buttons',
  password: 'Password',
};

export const PARENTAL_RATINGS = [
  'G', 'PG', 'PG-13', 'M', 'MA 15+', 'R', 'R 18+', 'NC-17',
  'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA', 'Unrated',
];

const DIR_CODE = { up: 'U', down: 'D', left: 'L', right: 'R' };
const DIR_GLYPH = { U: '▲', D: '▼', L: '◀', R: '▶' };

// Matches format.js's ratingLabel, plus maps empty / NR / Not Rated to "Unrated".
export function normalizeRating(cr) {
  const s = String(cr || '').trim().replace(/^[a-z]{2}\//i, '').replace(/^(MA|R|X)(15|18)\+$/i, '$1 $2+').toUpperCase();
  if (!s || s === 'NR' || s === 'NOT RATED' || s === 'UNRATED' || s === 'NONE') return 'Unrated';
  return s;
}

export function needsParentalCode(item) {
  if (!item || !pref('parentalEnabled') || !pref('parentalCode')) return false;
  const locked = pref('parentalRatings') || [];
  if (!locked.length) return false;
  const rating = normalizeRating(item.contentRating || item.parentContentRating || '');
  return locked.some(r => r.toUpperCase() === rating);
}

// Numerical keypad (4x3 grid + Cancel/OK) operable with just the D-pad.
function promptPin({ title, subtitle, masked }) {
  return new Promise(resolve => {
    const el = h('div', 'menu-overlay', document.body);
    const box = h('div', 'menu-box pc-box', el);
    h('div', 'menu-title', box).textContent = title || 'Enter code';
    if (subtitle) h('div', 'menu-sub', box).textContent = subtitle;
    const dots = h('div', 'pc-slots', box);
    const errEl = h('div', 'pc-err', box);

    const keys = [
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
      ['Del', '0', 'OK'],
      ['Cancel'],
    ];
    const grid = h('div', 'pc-pad', box);
    const btnEls = keys.map(row => {
      const rowEl = h('div', 'pc-row', grid);
      return row.map(k => {
        const b = h('div', 'pc-key' + (k === 'Cancel' ? ' pc-wide' : ''), rowEl);
        b.textContent = k;
        return b;
      });
    });

    let value = '';
    let r = 0;
    let c = 0;

    function render() {
      dots.innerHTML = '';
      for (let i = 0; i < PARENTAL_MAX; i++) {
        const slot = h('span', 'pc-slot' + (i < value.length ? ' on' : ''), dots);
        slot.textContent = i < value.length ? (masked ? '●' : value[i]) : '·';
      }
      btnEls.forEach((row, ri) => row.forEach((b, ci) => toggleClass(b, 'focus', ri === r && ci === c)));
    }
    render();

    function close(result) {
      router.setModal(null);
      if (el.parentNode) el.parentNode.removeChild(el);
      resolve(result);
    }

    router.setModal({
      onKey(action) {
        if (action === 'back') { close(null); return; }
        if (action === 'up') { r = Math.max(0, r - 1); c = Math.min(c, keys[r].length - 1); }
        else if (action === 'down') { r = Math.min(keys.length - 1, r + 1); c = Math.min(c, keys[r].length - 1); }
        else if (action === 'left') c = Math.max(0, c - 1);
        else if (action === 'right') c = Math.min(keys[r].length - 1, c + 1);
        else if (action === 'enter') {
          const k = keys[r][c];
          setText(errEl, '');
          if (k === 'Cancel') { close(null); return; }
          if (k === 'Del') value = value.slice(0, -1);
          else if (k === 'OK') {
            if (!value.length) { setText(errEl, 'Enter at least 1 digit'); return; }
            close(value);
            return;
          } else if (value.length < PARENTAL_MAX) {
            value += k;
          }
        }
        render();
      },
    });
  });
}

// Remote button sequence (Up / Down / Left / Right, up to 8 presses).
// Pressing OK with nothing entered cancels, so it can always be left without a Back key.
function promptButtons({ title, subtitle, masked }) {
  return new Promise(resolve => {
    const el = h('div', 'menu-overlay', document.body);
    const box = h('div', 'menu-box pc-box', el);
    h('div', 'menu-title', box).textContent = title || 'Enter button code';
    if (subtitle) h('div', 'menu-sub', box).textContent = subtitle;
    const slots = h('div', 'pc-slots', box);
    const hint = h('div', 'pc-hint', box);
    setText(hint, '▲ ▼ ◀ ▶ Enter code  ·  OK Confirm (or Cancel when empty)  ·  Back Delete');

    let value = '';

    function render() {
      slots.innerHTML = '';
      for (let i = 0; i < PARENTAL_MAX; i++) {
        const slot = h('span', 'pc-slot' + (i < value.length ? ' on' : ''), slots);
        slot.textContent = i < value.length ? (masked ? '●' : DIR_GLYPH[value[i]]) : '·';
      }
    }
    render();

    function close(result) {
      router.setModal(null);
      if (el.parentNode) el.parentNode.removeChild(el);
      resolve(result);
    }

    router.setModal({
      onKey(action) {
        if (DIR_CODE[action]) {
          if (value.length < PARENTAL_MAX) {
            value += DIR_CODE[action];
            render();
          }
          return;
        }
        if (action === 'enter') {
          close(value.length ? value : null);
          return;
        }
        if (action === 'back') {
          if (value.length) { value = value.slice(0, -1); render(); }
          else close(null);
        }
      },
    });
  });
}

export async function promptParentalCode({ type = pref('parentalType'), title, subtitle, masked = true } = {}) {
  if (type === 'buttons') return promptButtons({ title, subtitle, masked });
  if (type === 'password') {
    const text = await showPrompt({ title: title || 'Enter password', placeholder: 'Up to ' + PARENTAL_MAX + ' characters', secret: masked });
    if (text == null) return null;
    const trimmed = text.slice(0, PARENTAL_MAX);
    return trimmed.length ? trimmed : null;
  }
  return promptPin({ title, subtitle, masked });
}

// Prompts until the user enters the saved code or cancels. Resolves true/false.
export async function verifyParental({ title = 'Parental Controls', subtitle = '' } = {}) {
  const expected = pref('parentalCode');
  if (!expected) return true;
  let sub = subtitle;
  for (;;) {
    const entered = await promptParentalCode({ type: pref('parentalType'), title, subtitle: sub, masked: true });
    if (entered == null) return false;
    if (entered === expected) return true;
    sub = 'Wrong code. Try again.';
  }
}

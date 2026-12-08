// Rate a title: five stars that fill left to right, half a star at a time.
// ◀▶ change it, OK saves, Back leaves it as it was. All the way left is no
// rating (OK then clears one there was). Plex keeps 1–10: a star is 2.
import { h, setText } from '../util/dom.js';
import * as router from '../router.js';

const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.75 5.6 6.15.9-4.45 4.35 1.05 6.1L12 16.85l-5.5 2.9 1.05-6.1L3.1 9.3l6.15-.9z"/></svg>';

// Plex's 1–10 as stars: 7 → ★★★½ (none: '').
export function starText(r) {
  const n = Math.round(Number(r) || 0);
  return n > 0 ? '★'.repeat(Math.floor(n / 2)) + (n % 2 ? '½' : '') : '';
}

// The same as a row of star icons, a half star as its left half, to sit
// centred beside text (the ★ glyph sits on the baseline). '' for none.
const FULL = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.9 6.4 20l1.3-6.2L3 9.5l6.3-.7z"/></svg>';
const HALF = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 3L9.3 8.8 3 9.5l4.7 4.3L6.4 20 12 16.9z"/></svg>';
export function starIcons(r) {
  const n = Math.round(Number(r) || 0);
  return n > 0 ? '<span class="stars">' + FULL.repeat(Math.floor(n / 2)) + (n % 2 ? HALF : '') + '</span>' : '';
}

// value: the rating now (0–10, 0 none); onSave(rating): 1–10, or -1 to clear.
export function showRating({ title, subtitle = '', value = 0, onSave }) {
  const start = Math.max(0, Math.min(10, Math.round(Number(value) || 0)));
  let v = start;
  const el = h('div', 'menu-overlay', document.body);
  const box = h('div', 'menu-box rate-box', el);
  h('div', 'menu-title', box).textContent = title || 'Rate';
  if (subtitle) h('div', 'menu-sub', box).textContent = subtitle;
  const row = h('div', 'rate-stars', box);
  const fills = [];
  for (let i = 0; i < 5; i++) {
    const s = h('div', 'rate-star', row);
    s.innerHTML = STAR;
    const fill = h('div', 'rate-fill', s);
    fill.innerHTML = STAR;
    fills.push(fill);
  }
  const label = h('div', 'rate-label', box);
  h('div', 'rate-hint', box).textContent = '◀ ▶  change    OK  save';

  function render() {
    fills.forEach((f, i) => { f.style.width = Math.max(0, Math.min(2, v - i * 2)) * 50 + '%'; });
    const whole = Math.floor(v / 2);
    setText(label, v ? (whole ? whole : '') + (v % 2 ? '½' : '') + (v <= 2 ? ' star' : ' stars') : start ? 'Clear rating' : 'No rating');
  }
  render();

  function close() {
    router.setModal(null);
    if (el.parentNode) el.parentNode.removeChild(el);
  }

  router.setModal({
    onKey(action) {
      if (action === 'left' || action === 'right') { v = Math.max(0, Math.min(10, v + (action === 'left' ? -1 : 1))); render(); return; }
      if (action === 'back' || action === 'menu') { close(); return; }
      if (action === 'enter') {
        close();
        if (v !== start && onSave) onSave(v || -1);
      }
    },
  });
}

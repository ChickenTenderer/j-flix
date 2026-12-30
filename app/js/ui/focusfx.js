// How focus shows on tiles (Settings → Appearance → Focus style):
//   slide      the border glides to the next tile (in rows the tiles slide under it)
//   spotlight  the border, and the rest of the row or grid in use dimmed
//   magnify    no border: the focused poster grows, the two on each side a
//              little less (like the macOS Dock), and the rest is dimmed
//   pop        only the focused poster grows, with a thin border, in a blink;
//              nothing else moves or dims (the cheapest of them)
// Focus animation off makes every style jump instead (for TVs that struggle).
// All of it is CSS keyed on classes: focus-*, dim-others, no-anim on <html> (prefs.js), and mag0/1/2
// on tiles, which rows and grids set by distance from the focused one.
import { h, toggleClass, overflows } from '../util/dom.js';
import { pref } from '../util/prefs.js';

export const FOCUS_STYLES = {
  slide: 'Border',
  spotlight: 'Spotlight',
  magnify: 'Magnify',
  pop: 'Pop',
  popThick: 'Pop (thick)',
  glow: 'Glow',
  lift: 'Lift',
  underline: 'Underline',
  corners: 'Corner brackets',
  double: 'Double frame',
};

// Thumbnails (episode pictures, wide art) and list rows mark only the focused
// one: few fit on screen, so spreading would set every tile moving.
export function magnifySpread(kind) {
  return kind === 'wide' || kind === 'episode' || kind === 'list' ? 0 : 2;
}

// level: steps from the focused tile (0 is it); past the spread, -1.
// inUse: its row or grid has the focus. Every row has a tile at 0, but only
// the one in use scrolls its title.
export function magnify(tile, level, inUse = true) {
  if (tile._mag !== level) {
    tile._mag = level;
    toggleClass(tile.el, 'mag0', level === 0);
    toggleClass(tile.el, 'mag1', level === 1);
    toggleClass(tile.el, 'mag2', level === 2);
  }
  if (!tile.cap) return;
  if (level !== 0 || !inUse) { if (tile._mqFor != null) marqueeOff(tile); }
  else if (tile._mqFor !== tile.cap._text) marqueeSoon(tile);
}

// A focused title too long for its tile scrolls round in a loop after a
// moment, so it can be read; only in the row or grid in use (CSS). The text
// twice in a line, moved left by one copy and its gap, then round again.
const MARQUEE_WAIT = 900;    // ms on the tile before it starts
const MARQUEE_SPEED = 70;    // px a second
// A text can only be measured on a page that's showing, in its own font.
// Until then, ask again: measured once too early, it would never scroll.
const isMeasurable = el => el.clientWidth > 0 && !(document.fonts && document.fonts.status === 'loading');
function runText(el, text) {
  el.textContent = '';
  const run = h('span', 'mq', el);
  h('span', 'mq-a', run).textContent = text;
  h('span', 'mq-b', run).textContent = text;
  run.style.animationDuration = Math.max(3, run.firstChild.offsetWidth / MARQUEE_SPEED).toFixed(1) + 's'; // steady, no stop
}
function marqueeSoon(tile) {
  clearTimeout(tile._mqTimer);
  const cap = tile.cap;
  tile._mqFor = cap._text; // the title being scrolled, or waiting to be
  tile._mqTimer = setTimeout(() => {
    if (!cap.isConnected || !pref('scrollTitles') || cap.querySelector('.mq')) return;
    if (!isMeasurable(cap)) { marqueeSoon(tile); return; }
    if (overflows(cap)) runText(cap, cap._text != null ? cap._text : cap.textContent);
  }, MARQUEE_WAIT);
}
// Any other one-line text that's cut off (a menu's title): the same loop,
// for as long as it's shown.
export function loopText(el, wait = MARQUEE_WAIT) {
  clearTimeout(el._mqTimer);
  el._mqTimer = setTimeout(() => {
    if (!pref('scrollTitles') || !el.isConnected || el.querySelector('.mq')) return;
    if (!isMeasurable(el)) { loopText(el, wait); return; }
    if (!overflows(el)) return;
    runText(el, el.textContent);
    el.classList.add('mq-loop');
  }, wait);
}
// Plain again: another row has the focus.
export function stopLoop(el, text) {
  clearTimeout(el._mqTimer);
  if (!el.classList.contains('mq-loop')) return;
  el.classList.remove('mq-loop');
  el.textContent = text;
}
function marqueeOff(tile) {
  clearTimeout(tile._mqTimer);
  tile._mqFor = null;
  const cap = tile.cap;
  // Back to the plain title, unless a new one was set meanwhile (setText).
  if (cap.querySelector('.mq')) cap.textContent = cap._text != null ? cap._text : cap.querySelector('.mq-a').textContent;
}

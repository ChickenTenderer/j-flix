// Home's rows step as in Plex's app: the focused title's
// details belong to its row and move with it. Down a row, the old details
// go up with their row and the new ones rise from behind the row coming up;
// up a row, the old ones tuck down behind their row and the new ones come
// down with theirs. The details lie under the rows (the tiles cover them as
// they pass). The rows above the focused one stand the details' height
// higher (DETAILS_H), so the old row goes on up past the details, with
// them, and off the top. Called before the details change: a copy of the
// old ones does the leaving while the real ones arrive.
import { isFast } from '../input.js';
import { pref } from '../util/prefs.js';

const stepMs = () => (pref('scrollSpeed') === 'smooth' ? 450 : 280); // as app.css --vstep
let endsAt = 0;

// How long until the step under way has landed (0: none): the new backdrop
// and colours wait for it, so they come once the old row is out of frame.
export function stepLeft() {
  return Math.max(0, endsAt - Date.now());
}

// Moves along a row that come quickly one after another (presses in a row, an
// arrow held) take the picture away and leave the details on the title last
// landed on (the colours stay); once the focus stops, the title it landed on
// comes in. onMoving(): a run starts; onLanded(item): it ended on item.
const QUICK_MS = 300; // a press this soon after the last one is part of a run
const SETTLE_MS = 200; // no press for this long: the focus has landed
export function focusSettle(onMoving, onLanded) {
  let last = 0;
  let timer = 0;
  let moving = false;
  return {
    // A move along a row to item: true while in a run (don't show item yet).
    move(item) {
      const now = Date.now();
      // A held arrow is a run from its first repeat, which the TV only starts
      // after about half a second.
      const quick = moving || now - last < QUICK_MS || isFast();
      last = now;
      if (!quick) return false;
      if (!moving) { moving = true; onMoving(); }
      clearTimeout(timer);
      timer = setTimeout(() => { moving = false; onLanded(item); }, SETTLE_MS);
      return true;
    },
    // Anything else moved the focus (another row, the carousel): no landing.
    cancel() { clearTimeout(timer); moving = false; last = 0; },
  };
}
// The details' room above the focused row: rows above it stand this much
// higher. More than the focused row's top (600 on Home and Recommended), so
// the row above rests out of frame, not under the top bar.
export const DETAILS_H = 620;

// info: the details' element; gone: how far the old ones move (with their
// row); from: where the new ones start, from their place (where their row
// was, relative to where it lands).
export function stepDetails(info, gone, from) {
  if (!info.parentNode || isFast() || document.documentElement.classList.contains('no-anim')) return;
  const ms = stepMs();
  // In smooth mode the row takes 450ms to settle, but the backdrop can start
  // arriving earlier so it fades in as the row glides into place.
  endsAt = Date.now() + (pref('scrollSpeed') === 'smooth' ? 200 : ms);
  if (info._stepRaf) { cancelAnimationFrame(info._stepRaf); info._stepRaf = 0; }
  if (info._ghostTimer) { clearTimeout(info._ghostTimer); info._ghostTimer = 0; }
  if (info._ghost && info._ghost.parentNode) info._ghost.parentNode.removeChild(info._ghost);
  const ghost = info.cloneNode(true);
  ghost.classList.add('info-ghost');
  info.parentNode.insertBefore(ghost, info);
  info._ghost = ghost;
  info.classList.remove('info-step');
  info.style.transform = 'translateY(' + from + 'px)';
  info.style.opacity = '0';
  // Double-rAF lets the browser commit the starting transform without a
  // synchronous reflow (offsetHeight) blocking the keypress frame.
  info._stepRaf = requestAnimationFrame(() => {
    info._stepRaf = requestAnimationFrame(() => {
      info._stepRaf = 0;
      ghost.style.transform = 'translateY(' + gone + 'px)';
      ghost.style.opacity = '0';
      info.classList.add('info-step');
      info.style.transform = '';
      info.style.opacity = '';
    });
  });
  info._ghostTimer = setTimeout(() => {
    info._ghostTimer = 0;
    if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
    if (info._ghost === ghost) info._ghost = null;
  }, ms + 80);
}

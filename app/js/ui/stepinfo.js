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

const MS = 280; // as app.css --step
let endsAt = 0;

// How long until the step under way has landed (0: none): the new backdrop
// and colours wait for it, so they come once the old row is out of frame.
export function stepLeft() {
  return Math.max(0, endsAt - Date.now());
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
  endsAt = Date.now() + MS;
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
  }, MS + 80);
}

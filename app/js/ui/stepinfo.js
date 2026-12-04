// Home's rows step as Plex's app and Velox for Apple TV: the focused title's
// details belong to its row and move with it. Down a row, the old details
// go up with their row and the new ones rise from behind the row coming up;
// up a row, the old ones tuck down behind their row and the new ones come
// down with theirs. The details lie under the rows (the tiles cover them as
// they pass). The rows above the focused one stand the details' height
// higher (DETAILS_H), so the old row goes on up past the details, with
// them, and off the top. Called before the details change: a copy of the
// old ones does the leaving while the real ones arrive.
import { isFast } from '../input.js';

const MS = 450; // as app.css --step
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
  const ghost = info.cloneNode(true);
  ghost.classList.add('info-ghost');
  info.parentNode.insertBefore(ghost, info);
  requestAnimationFrame(() => {
    ghost.style.transform = 'translateY(' + gone + 'px)';
    ghost.style.opacity = '0';
  });
  setTimeout(() => { if (ghost.parentNode) ghost.parentNode.removeChild(ghost); }, MS + 80);
  info.classList.remove('info-step');
  info.style.transform = 'translateY(' + from + 'px)';
  info.style.opacity = '0';
  void info.offsetHeight;
  info.classList.add('info-step');
  info.style.transform = '';
  info.style.opacity = '';
}

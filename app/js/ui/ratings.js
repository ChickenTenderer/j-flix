// Critic/audience scores with source icons (Rotten Tomatoes, IMDb, TMDB),
// and awards (Oscars for films, Emmys for shows; from plex.tv, filled in when they arrive).
// Settings → Library → Rating logos: One colour shows them in grey.
import { ratings } from '../util/format.js';
import { pref } from '../util/prefs.js';
import { cachedAwards, loadAwards } from '../plex/discover.js';
import * as icons from './icons.js';

// Official logos as images; the plain star is inline SVG. One colour keeps
// each logo's detail (the tomato's leaf, the popcorn's stripes) in grey.
const LOGOS = { rtFresh: 1, rtRotten: 1, rtUpright: 1, rtSpilled: 1, imdb: 1, tmdb: 1 };
export const RATING_SOURCES = { rt: 'Rotten Tomatoes', imdb: 'IMDb', tmdb: 'TMDB', oscars: 'Awards' };
const DEFAULT_ORDER = ['rt', 'imdb', 'tmdb', 'oscars'];

export function ratingConfig(scope = 'detail') {
  const orderKey = scope === 'home' ? 'homeRatingOrder' : 'ratingOrder';
  const hiddenKey = scope === 'home' ? 'homeRatingHidden' : 'ratingHidden';
  const saved = Array.isArray(pref(orderKey)) ? pref(orderKey) : [];
  const order = saved.filter(k => RATING_SOURCES[k]);
  DEFAULT_ORDER.forEach(k => { if (!order.includes(k)) order.push(k); });
  const rawHidden = Array.isArray(pref(hiddenKey)) ? pref(hiddenKey).slice() : [];
  if (scope !== 'home' && !rawHidden.length && pref('showOscars') === false) rawHidden.push('oscars');
  const hidden = rawHidden.filter(k => RATING_SOURCES[k]);
  return { order, hidden };
}

function sourceOf(icon) {
  if (icon === 'imdb') return 'imdb';
  if (icon === 'tmdb') return 'tmdb';
  if (icon === 'rtFresh' || icon === 'rtRotten' || icon === 'rtUpright' || icon === 'rtSpilled') return 'rt';
  return 'other';
}

function logo(icon, isMono) {
  return '<img' + (isMono ? ' class="mono"' : '') + ' src="img/ratings/' + icon + '.png" alt="">';
}

// "×4" for wins; a title only nominated shows its nominations, "4 nom.".
function awardText(o) {
  return o.wins ? '×' + o.wins : o.nominations + ' nom.';
}

export function renderRatings(el, item, scope = 'detail') {
  const { order, hidden } = ratingConfig(scope);
  const isMono = pref(scope === 'home' ? 'homeRatingLogos' : 'ratingLogos') === 'mono';
  const bySource = { rt: [], imdb: [], tmdb: [], other: [] };
  ratings(item).forEach(r => {
    const src = sourceOf(r.icon);
    if (hidden.includes(src)) return;
    bySource[src].push('<span class="rating rating-' + r.icon + '">' + (LOGOS[r.icon] ? logo(r.icon, isMono) : icons[r.icon]) + r.text + '</span>');
  });
  const showAwards = !hidden.includes('oscars');
  const awards = showAwards ? cachedAwards(item) : null;
  const parts = [];
  order.forEach(src => {
    if (hidden.includes(src)) return;
    if (src === 'oscars') {
      if (awards) {
        const isEmmy = awards.kind === 'emmy';
        const iconSvg = isEmmy ? (isMono ? icons.emmyMono : icons.emmy) : (isMono ? icons.statuetteMono : icons.statuette);
        parts.push('<span class="rating ' + (isEmmy ? 'rating-emmy' : 'rating-oscar') + '" title="' + (isEmmy ? 'Emmys' : 'Oscars') + '">' + iconSvg + awardText(awards) + '</span>');
      }
    } else if (bySource[src]) {
      parts.push(...bySource[src]);
    }
  });
  if (bySource.other.length) parts.push(...bySource.other);
  const html = parts.join('');
  el._item = item;
  // Skip the write when nothing changed; hero/focus updates call this often.
  if (el._html !== html) {
    el._html = html;
    el.innerHTML = html;
  }
  // Not asked yet: ask, and redraw if this item is still the one shown.
  if (awards === undefined) loadAwards(item).then(o => { if (o && el._item === item) renderRatings(el, item, scope); });
}

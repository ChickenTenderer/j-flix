// A movie or show that isn't in the library, as Seerr (TMDB) has it:
// the backdrop, poster, title, tagline, year, runtime, genres,
// ratings and story, where it stands in Seerr (each season of a show), and
// Request. Opened from Search's "Not in your library", Home's Requests row,
// and the Watchlist's and Explore's titles that aren't here.
import { addClock } from '../ui/clock.js';
import { h, setText, toggleClass, fitText } from '../util/dom.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { session } from '../session.js';
import { duration } from '../util/format.js';
import { renderRatings } from '../ui/ratings.js';
import * as icons from '../ui/icons.js';
import { discoverId, onWatchlist, setWatchlisted, rateDiscover, discoverRatings } from '../plex/discover.js';
import { showRating, starText } from '../ui/rating.js';
import * as seerr from '../plex/seerr.js';
import { openRequest } from '../ui/request.js';
import { error } from '../util/log.js';

export function RequestTitleScreen(initial, { openItem }) {
  const el = h('div', 'screen detail request-page');
  const ambience = useAmbience();
  const art = new HeroArt(el, 'hero-art detail-art');
  const poster = h('div', 'request-poster', el);
  const posterImg = h('img', '', poster);
  const body = h('div', 'detail-body request-body', el);
  const pageClock = addClock(el, { page: true });
  const title = h('h1', 'detail-title', body);
  const sub = h('div', 'detail-sub', body);
  const metaRow = h('div', 'detail-meta', body);
  const meta = h('span', '', metaRow);
  const ratingsEl = h('span', 'ratings', metaRow);
  const status = h('div', 'request-status', body);
  const summary = h('p', 'detail-summary', body);
  const seasonsEl = h('div', 'request-seasons', body);
  const buttonsEl = h('div', 'detail-buttons', body);

  let alive = true;
  let ref = initial.seerr || null;
  let t = null;
  let failed = '';
  let ratings = [];
  let watchlisted = null;
  let myRating = null; // your plex.tv rating, 1–10 (0 none); null until known
  let buttons = [];
  let index = 0;
  const wlId = discoverId(initial);
  const server = () => session.server;
  const img = (path, w, hh) => (path ? server().image(path, w, hh) : '');

  function metaText() {
    const parts = [];
    const year = (t && t.year) || initial.year;
    if (year) parts.push(String(year));
    parts.push(initial.type === 'movie' ? 'Movie' : 'TV show');
    if (t && t.ref.type === 'tv' && t.seasons.length) parts.push(t.seasons.length + (t.seasons.length === 1 ? ' season' : ' seasons'));
    if (t && t.runtime > 0) parts.push(duration(t.runtime * 60000));
    return parts.concat(((t && t.genres) || []).slice(0, 3)).join('  ·  ');
  }

  function statusText() {
    if (!t) return failed ? '' : 'Asking Seerr…';
    if (t.ratingKey && t.status.media === 5) return 'In your library';
    return seerr.describe(t.status, 'Not in your library');
  }

  // A show's seasons and where each stands.
  function seasonsText() {
    if (!t || t.ref.type !== 'tv') return '';
    return t.seasons.map(s => 'S' + s.number + ' ' + (s.status.media === 5 ? '✓' : (seerr.statusLabel(s.status) || '–').toLowerCase())).join('     ');
  }

  function render() {
    const name = (t && t.name) || initial.title || '';
    setText(title, name);
    fitText(title, 70, 42);
    setText(sub, (t && t.tagline) || '');
    setText(meta, metaText());
    renderRatings(ratingsEl, { type: initial.type, Rating: ratings });
    setText(status, statusText());
    setText(summary, failed || (t && t.overview) || initial.summary || '');
    setText(seasonsEl, seasonsText());
    const posterPath = (t && t.poster) || initial.thumb;
    const p = img(posterPath, 450, 675);
    if (posterImg.getAttribute('src') !== p) posterImg.src = p;
    toggleClass(poster, 'hidden', !p);
    art.set(img((t && t.backdrop) || initial.art, 1920, 1080));
    renderButtons();
  }

  function renderButtons() {
    buttonsEl.innerHTML = '';
    buttons = [];
    const add = (icon, label, run) => {
      const b = h('div', 'btn', buttonsEl);
      b.innerHTML = icon;
      h('span', '', b).textContent = label;
      buttons.push({ el: b, run });
    };
    if (t && t.ratingKey) {
      add(icons.play, 'Open in your library', () => server().metadata(t.ratingKey).then(local => { if (local) openItem(local); }, e => error('open from Seerr failed', e)));
    }
    if (t) {
      const open = t.ref.type === 'movie' ? seerr.requestable(t.status) : t.seasons.some(s => seerr.requestable(s.status));
      const label = open ? (t.ref.type === 'movie' ? 'Request' : 'Request…') : t.ref.type === 'movie' ? seerr.statusLabel(t.status) || 'Requested' : 'Seasons…';
      add(open ? icons.plusCircle : icons.clockIcon, label, () => openRequest(Object.assign({}, initial, { seerr: ref }), load));
    }
    if (wlId && watchlisted != null) {
      add(icons.bookmark, watchlisted ? 'On Watchlist' : 'Watchlist', () => {
        const next = !watchlisted;
        setWatchlisted(wlId, next).then(() => { watchlisted = next; if (alive) renderButtons(); }, e => error('watchlist failed', e));
      });
    }
    // Rated in plex.tv (not your server's), like Plex's own apps; in the
    // library it's rated there instead (its own page).
    if (wlId && myRating != null && !(t && t.ratingKey)) {
      add(icons.star, myRating ? starText(myRating) : 'Rate', () => showRating({
        title: (t && t.name) || initial.title || 'Rate', subtitle: initial.year ? String(initial.year) : '', value: myRating,
        onSave: r => rateDiscover(wlId, r).then(() => { myRating = r > 0 ? r : 0; if (alive) renderButtons(); }, e => error('rating failed', e)),
      }));
    }
    index = Math.max(0, Math.min(index, buttons.length - 1));
    buttons.forEach((b, i) => toggleClass(b.el, 'focus', i === index));
  }

  async function load() {
    try {
      if (!ref) ref = await seerr.refFor(initial);
      if (!ref) { failed = 'Seerr can\'t be asked about this one: Plex has no TMDB id for it.'; render(); return; }
      t = await seerr.title(ref);
      failed = '';
    } catch (e) {
      failed = e.message;
    }
    if (!alive) return;
    render();
    if (t && !ratings.length) {
      ratings = await seerr.ratingsOf(t);
      if (alive) render();
    }
  }

  if (wlId) onWatchlist(wlId).then(on => { watchlisted = on; if (alive) renderButtons(); }, () => {});
  if (wlId) discoverRatings([wlId]).then(r => { myRating = r[wlId] || 0; if (alive) renderButtons(); }, () => {});
  render();
  load();

  return {
    el,
    name: 'request',
    onShow() { ambience.restore(); fitText(title, 70, 42); },
    onKey(action) {
      if (action === 'left') { index = Math.max(0, index - 1); renderButtons(); return true; }
      if (action === 'right') { index = Math.min(buttons.length - 1, index + 1); renderButtons(); return true; }
      if (action === 'enter') { if (buttons[index]) buttons[index].run(); return true; }
      if (action === 'menu') { openRequest(Object.assign({}, initial, { seerr: ref }), load); return true; }
      if (action === 'up') return false; // the Home button
      return action === 'down';
    },
    destroy() { alive = false; pageClock.stop(); art.destroy(); },
  };
}

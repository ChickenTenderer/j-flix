// Diary (Insights → Diary): the films you've watched, from the server's watch
// history. Two views, switched at the top: Diary, each viewing by month and
// day with its poster, year, your rating and ⟳ for one seen before; Films,
// the films as a poster grid, last watched first, your stars under each.
// OK opens a title, holding OK rates it (ui/rating.js, half stars: on your
// server, or in plex.tv for a film no longer on it).
// Over Insights' period. The history is the server owner's to read.
import { h, setText, setTransform, toggleClass } from '../util/dom.js';
import { addClock } from '../ui/clock.js';
import { Grid } from '../ui/grid.js';
import { session, serverOf } from '../session.js';
import { showMenu } from '../ui/menu.js';
import { showRating, starText as stars } from '../ui/rating.js';
import { load as loadImage } from '../ui/images.js';
import { request } from '../plex/client.js';
import { discoverId, rateDiscover, discoverRatings } from '../plex/discover.js';
import { enabled as seerrEnabled, call as seerrCall } from '../plex/seerr.js';
import { error } from '../util/log.js';
import * as icons from '../ui/icons.js';
import * as store from '../util/store.js';
import { W, H } from '../util/screen.js';

const DISCOVER = 'https://discover.provider.plex.tv';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const VIEWS = ['Diary', 'Films'];
const PAGE = 1000;       // history entries per request
const MOST = 20000;      // and no more than this many
// As the library's List view: 150-high rows 40 apart, the focused row second
// from the top, a card behind it.
const ROW = 150;         // a diary row's height
const STEP = ROW + 40;   // from one row to the next
const TOP = 250;         // where the list starts
const POOL = Math.ceil((H - TOP) / STEP) + 3;

const keyOf = v => { const k = String(v == null ? '' : v).split('/').pop(); return /^\d+$/.test(k) ? k : null; };

const norm = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const yearOf = p => p.year || (p.originallyAvailableAt ? +String(p.originallyAvailableAt).slice(0, 4) : null);
const lostKey = p => (p.librarySectionID || '') + ':' + norm(p.title) + ':' + (yearOf(p) || '');

// The films of viewings without a key, by title (and year, a year either
// side) in their library; four at a time. lostKey(play) → the film.
async function findAgain(plays, server) {
  const want = new Map();
  plays.forEach(p => { if (p.title) want.set(lostKey(p), p); });
  const todo = [...want.values()];
  const out = {};
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++];
      const path = p.librarySectionID ? '/library/sections/' + p.librarySectionID + '/all' : '/library/all';
      const mc = await server.get(path, { type: 1, title: p.title }, { maxAge: 600000 }).catch(() => ({}));
      const y = yearOf(p);
      const hit = (mc.Metadata || []).find(m => norm(m.title) === norm(p.title) && (!y || !m.year || Math.abs(m.year - y) <= 1));
      if (hit) out[lostKey(p)] = hit;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

// Films no longer on the server, by exact title and year in Plex's catalogue
// (discover search), remembered (store diaryCatalogue). Not openable (no ratingKey).
const catalogue = new Map(Object.entries(store.get('diaryCatalogue') || {}));
const saveCatalogue = () => store.set('diaryCatalogue', Object.fromEntries(catalogue));
async function fromCatalogue(plays) {
  const want = new Map();
  plays.forEach(p => { if (p.title) want.set(lostKey(p), p); });
  const todo = [...want.entries()];
  const out = {};
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const [key, p] = todo[next++];
      if (!catalogue.has(key) || (catalogue.get(key) && !catalogue.get(key).thumb)) { // no poster: try again
        const y = yearOf(p);
        const json = await request(DISCOVER + '/library/search?searchTypes=movies&searchProviders=discover&limit=10&query='
          + encodeURIComponent(p.title), { token: session.token }).catch(() => ({}));
        const hits = ((json.MediaContainer || {}).SearchResults || []).flatMap(r => r.SearchResult || []).map(r => r.Metadata || {});
        const m = hits.find(x => norm(x.title) === norm(p.title) && (!y || !x.year || Math.abs(x.year - y) <= 1));
        const poster = (m && (m.thumb || ((m.Image || []).find(i => i.type === 'coverPoster') || {}).url)) || await seerrPoster(p.title, y);
        catalogue.set(key, m || poster ? { title: (m && m.title) || p.title, year: (m && m.year) || y, thumb: poster, guid: m && m.guid } : null);
      }
      if (catalogue.get(key)) out[key] = Object.assign({}, catalogue.get(key)); // its own: the rating goes on it
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (todo.length) saveCatalogue();
  return out;
}

// Seerr's TMDB poster for a film the catalogue has none for (Seerr set up).
async function seerrPoster(title, year) {
  if (!seerrEnabled()) return '';
  const q = encodeURIComponent(title).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const page = await seerrCall('/search?query=' + q + '&page=1').catch(() => null);
  const r = ((page && page.results) || []).find(x => x.mediaType === 'movie' && x.posterPath && norm(x.title) === norm(title)
    && (!year || !x.releaseDate || Math.abs(+x.releaseDate.slice(0, 4) - year) <= 1));
  return r ? 'https://image.tmdb.org/t/p/w342' + r.posterPath : '';
}

// accountID: whose diary (Insights' Just me account); none, the owner's whole history.
// from: since when (unix seconds; 0 all time), period its name (Insights' period).
export function DiaryScreen({ accountID = null, from = 0, period = '', openItem, openRemote } = {}) {
  // A film in the library: its page. One that's gone: its Details and request page.
  const go = item => {
    if (!item) return;
    if (item.ratingKey) { if (openItem) openItem(item); }
    else if (item.guid && openRemote) openRemote(Object.assign({ type: 'movie' }, item));
  };
  const el = h('div', 'screen diary');
  const head = h('div', 'lib-head', el);
  h('h1', 'lib-title', head).textContent = 'Diary';
  if (period) h('div', 'lib-count diary-period', head).textContent = period;
  const count = h('div', 'lib-count', head);
  const tabs = h('div', 'diary-tabs', head);
  const tabEls = VIEWS.map(v => { const t = h('div', 'ins-chip', tabs); t.textContent = v; return t; });
  const clock = addClock(el, { page: true });
  const note = h('div', 'ins-note diary-note', el);
  const listEl = h('div', 'diary-list', el);
  const colsEl = h('div', 'diary-cols', listEl);
  ['Month', 'Day', 'Film', 'Rating'].forEach(t => { h('span', '', colsEl).textContent = t; });
  // The rows slide under a fade below the column names.
  const clip = h('div', 'diary-clip', listEl);
  const track = h('div', 'diary-track', clip);

  let view = 0;
  let inTabs = false;
  let alive = true;
  let entries = [];      // each viewing, newest first: { item, at, again }
  let films = [];        // each film once, last watched first
  let index = 0;
  let grid = null;

  const pool = [];
  for (let i = 0; i < POOL; i++) {
    const r = h('div', 'diary-row', track);
    const month = h('div', 'diary-month', r);
    const mName = h('div', 'diary-month-name', month);
    const mYear = h('div', 'diary-month-year', month);
    const day = h('div', 'diary-day', r);
    // The film as a list row, without the details: poster, title, year.
    const pic = h('div', 'diary-pic', r);
    // No poster (a film the catalogue hasn't one for): its title on a blank card.
    const ph = h('div', 'poster-ph', pic);
    const img = h('img', '', pic);
    img.alt = '';
    const text = h('div', 'diary-text', r);
    const line = h('div', 'diary-line', text);
    const title = h('span', 'diary-title', line);
    const again = h('i', 'diary-again', line);
    again.innerHTML = icons.restart;
    const year = h('div', 'diary-year', text);
    const rating = h('div', 'diary-stars', r);
    pool.push({ r, month, mName, mYear, day, ph, img, title, year, rating, again, at: -1 });
  }

  // The rows around the focused one, from the pool (a row per pool slot, by index).
  function renderList() {
    const top = Math.max(0, index - 1);
    const first = Math.max(0, top - 1);
    setTransform(track, 'translateY(' + -top * STEP + 'px)');
    for (let i = first; i < first + POOL; i++) {
      const p = pool[i % POOL];
      const e = entries[i];
      p.r.style.display = e ? '' : 'none';
      toggleClass(p.r, 'on', !!e && !inTabs && i === index);
      if (!e || p.at === i) continue;
      p.at = i;
      setTransform(p.r, 'translateY(' + i * STEP + 'px)');
      const d = new Date(e.at * 1000);
      const prev = entries[i - 1] && new Date(entries[i - 1].at * 1000);
      const newMonth = !prev || prev.getMonth() !== d.getMonth() || prev.getFullYear() !== d.getFullYear();
      p.month.style.visibility = newMonth ? '' : 'hidden';
      setText(p.mName, MONTHS[d.getMonth()]);
      setText(p.mYear, String(d.getFullYear()));
      setText(p.day, String(d.getDate()).padStart(2, '0'));
      setText(p.ph, e.item.title || '');
      loadImage(p.img, e.item.thumb ? session.server.image(e.item.thumb, 150, 225) : '');
      setText(p.title, e.item.title || '');
      setText(p.year, e.item.year ? String(e.item.year) : '');
      setText(p.rating, stars(e.item.userRating));
      p.again.style.display = e.again ? '' : 'none';
    }
  }

  function makeGrid() {
    const cols = 9;
    const gapX = 30;
    const w = Math.floor((W - 192 - gapX * (cols - 1)) / cols);
    grid = new Grid({
      cols, kind: 'grid', size: { w, h: Math.round(w * 1.5) }, gapX, gapY: 18, captionH: 64,
      top: TOP - 40, height: H - TOP + 40, total: films.length,
      getItem: i => films[i],
      onFocus: () => {},
      onSelect: go,
      onNeed: () => {},
    });
    grid.el.classList.add('diary-grid');
    el.appendChild(grid.el);
  }

  function render() {
    tabEls.forEach((t, i) => { toggleClass(t, 'on', i === view); toggleClass(t, 'focus', inTabs && i === view); });
    listEl.style.display = view === 0 && entries.length ? '' : 'none';
    if (view === 1 && !grid && films.length) makeGrid();
    if (grid) grid.el.style.display = view === 1 ? '' : 'none';
    toggleClass(el, 'in-tabs', inTabs);
    setText(count, view === 0 ? plural(entries.length, 'viewing', 'viewings') : plural(films.length, 'film', 'films'));
    if (view === 0) renderList();
    else if (grid) grid.refresh();
  }
  const plural = (n, one, many) => (n ? n + ' ' + (n === 1 ? one : many) : '');

  async function load() {
    setText(note, 'Reading the watch history…');
    const server = session.server;
    try {
      // The whole history, a page at a time, films only.
      let plays = [];
      for (let start = 0; start < MOST; start += PAGE) {
        const params = { sort: 'viewedAt:desc', 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': PAGE };
        if (accountID) params.accountID = accountID;
        let mc;
        try {
          mc = await server.get('/status/sessions/history/all', params);
        } catch (e) {
          if (!start) { setText(note, 'The watch history is only open to the server\'s owner.'); return; }
          break;
        }
        if (!alive) return;
        const got = mc.Metadata || [];
        plays = plays.concat(got.filter(p => p.type === 'movie' && p.viewedAt >= from));
        // Newest first: past the period's start, the rest is older still.
        if (got.length < PAGE || (got.length && got[got.length - 1].viewedAt < from)) break;
      }
      if (!plays.length) { setText(note, from ? 'No films watched in this time.' : 'No films in the watch history yet.'); return; }
      // Each film's details (poster, year, your rating), fifty at a time.
      const keys = [...new Set(plays.map(p => keyOf(p.ratingKey || p.key)).filter(Boolean))];
      const details = {};
      for (let i = 0; i < keys.length; i += 50) {
        const mc = await server.get('/library/metadata/' + keys.slice(i, i + 50).join(',')).catch(() => ({}));
        (mc.Metadata || []).forEach(m => { details[String(m.ratingKey)] = m; });
        if (!alive) return;
      }
      // A viewing whose film was replaced or added again has lost its key (only
      // the title and date are left): the film found again by title and year.
      // What the history has, at once; the films whose key was lost (replaced
      // or removed) filled in as they're found again.
      const lost = plays.filter(p => !keyOf(p.ratingKey || p.key));
      const found = {};
      build(plays, details, found);
      setText(note, '');
      render();
      Object.assign(found, await findAgain(lost, server));
      if (!alive) return;
      build(plays, details, found);
      render();
      // Gone from the library: its poster and year from Plex's catalogue.
      Object.assign(found, await fromCatalogue(lost.filter(p => !found[lostKey(p)])));
      if (!alive) return;
      // Their ratings, kept in plex.tv (not on your server).
      const gone = Object.values(found).filter(m => !m.ratingKey && discoverId(m));
      const rated = await discoverRatings([...new Set(gone.map(discoverId))]).catch(() => ({}));
      gone.forEach(m => { m.userRating = rated[discoverId(m)]; });
      if (!alive) return;
      build(plays, details, found);
      render();
    } catch (e) {
      error('diary failed', e);
      setText(note, 'Couldn\'t read the watch history.');
    }
  }

  // Oldest first to know which were seen before, then newest first. A film
  // not found keeps what the history says (not openable).
  function build(plays, details, found) {
    const seen = new Set();
    entries = plays.slice().reverse().map(p => {
      const k = keyOf(p.ratingKey || p.key);
      const item = details[k] || found[lostKey(p)] || { title: p.title, year: yearOf(p), thumb: p.thumb };
      const id = item.guid || k || p.title;
      const e = { item, at: p.viewedAt, again: seen.has(id) };
      seen.add(id);
      return e;
    }).reverse();
    const once = new Set();
    films = entries.filter(e => {
      const id = e.item.guid || e.item.ratingKey || e.item.title;
      if (once.has(id)) return false;
      once.add(id);
      return true;
    }).map(e => Object.assign({}, e.item, { sub: stars(e.item.userRating) }));
    pool.forEach(p => { p.at = -1; });
    if (grid) grid.setTotal(films.length);
  }

  // Hold OK: your rating, ½ to 5 stars. Only a film still in the library can be rated.
  function rate(item) {
    if (!item) return;
    // In the library: rated on your server. Gone from it: in plex.tv, as Plex's
    // own apps rate what you don't have.
    const id = !item.ratingKey && discoverId(item);
    if (!item.ratingKey && !id) {
      showMenu({ title: item.title || 'Rate', subtitle: 'Plex doesn\u2019t know this film, so it can\u2019t be rated.',
        items: [{ label: 'OK', run: () => {} }] });
      return;
    }
    const same = x => (item.ratingKey ? x.ratingKey === item.ratingKey : x.guid === item.guid);
    const set = r => (id ? rateDiscover(id, r) : serverOf(item).rate(item.ratingKey, r)).then(() => {
      // The same film everywhere in the list (entries share its details).
      const v = r > 0 ? r : undefined;
      entries.forEach(e => { if (same(e.item)) e.item.userRating = v; });
      films.forEach(f => { if (same(f)) { f.userRating = v; f.sub = stars(v); } });
      pool.forEach(p => { p.at = -1; });
      if (grid) grid.setTotal(films.length);
      render();
      if (!id) serverOf(item).invalidate();
    }, e => error('rating failed', e));
    showRating({ title: item.title, subtitle: item.year ? String(item.year) : '', value: item.userRating, onSave: set });
  }

  render();
  load();

  return {
    el,
    name: 'diary',
    onShow() { if (grid && view === 1) grid.refresh(); },
    onKey(action) {
      if (inTabs) {
        switch (action) {
          case 'left': case 'right': view = action === 'left' ? 0 : 1; render(); return true;
          case 'down': case 'enter': inTabs = false; render(); return true;
          case 'back': inTabs = false; render(); return true;
          case 'up': return false; // the Home button
        }
        return true;
      }
      if (view === 1 && grid) {
        switch (action) {
          case 'left': grid.move(-1, 0); return true;
          case 'right': grid.move(1, 0); return true;
          case 'up':
            if (grid.index < grid.cols) { inTabs = true; render(); return true; }
            grid.move(0, -1); return true;
          case 'down': grid.move(0, 1); return true;
          case 'enter': grid.select(); return true;
          case 'menu': rate(grid.current()); return true;
        }
        return false;
      }
      switch (action) {
        case 'up':
          if (index === 0) { inTabs = true; render(); return true; }
          index--; renderList(); return true;
        case 'down': index = Math.max(0, Math.min(entries.length - 1, index + 1)); renderList(); return true;
        case 'left': case 'right':
          // A month at a time: to the first viewing of the next (or this) month.
          index = jumpMonth(action === 'right' ? 1 : -1); renderList(); return true;
        case 'enter': {
          const e = entries[index];
          go(e && e.item);
          return true;
        }
        case 'menu': rate(entries[index] && entries[index].item); return true;
      }
      return false;
    },
    destroy() { alive = false; clock.stop(); },
  };

  function jumpMonth(dir) {
    if (!entries.length) return 0;
    const ym = i => { const d = new Date(entries[i].at * 1000); return d.getFullYear() * 12 + d.getMonth(); };
    let i = index;
    if (dir > 0) {
      const m = ym(i);
      while (i < entries.length - 1 && ym(i) === m) i++;
    } else {
      // To this month's first row, or the previous month's if already there.
      if (i > 0 && ym(i - 1) === ym(i)) { while (i > 0 && ym(i - 1) === ym(index)) i--; } else if (i > 0) {
        i--;
        const m = ym(i);
        while (i > 0 && ym(i - 1) === m) i--;
      }
    }
    return i;
  }
}

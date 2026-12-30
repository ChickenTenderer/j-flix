// Diary (Insights → Diary): the films you've watched. Just me: from your plex.tv
// account's watch history (plex/community.js: every server, films marked
// watched in plex.tv, dates as changed there); Everyone, or when plex.tv can't
// be read: from the server's watch history. Two views, switched at the top: List, each viewing by month and
// day with its poster, year, your rating and ⟳ for one seen before; Grid,
// each film once as a poster grid, last watched first, your stars under each.
// OK opens a title, holding OK rates it (ui/rating.js, half stars: on your
// server, or in plex.tv for a film no longer on it).
// Over Insights' period. The server's history is the server owner's to read.
import { h, setText, setTransform, toggleClass } from '../util/dom.js';
import { TopNav } from '../ui/topnav.js';
import { Grid } from '../ui/grid.js';
import { session, serverOf } from '../session.js';
import { showMenu } from '../ui/menu.js';
import { showRating, starText as stars } from '../ui/rating.js';
import { load as loadImage } from '../ui/images.js';
import { request } from '../plex/client.js';
import { discoverId, rateDiscover, discoverRatings, markUnwatched } from '../plex/discover.js';
import { enabled as seerrEnabled, call as seerrCall } from '../plex/seerr.js';
import { watchHistory, setActivityDate, removeActivity, playsOf } from '../plex/community.js';
import { showDatePick, earliestFor } from '../ui/datepick.js';
import { setFocusLine } from '../ui/focusline.js';
import { error } from '../util/log.js';
import * as icons from '../ui/icons.js';
import * as store from '../util/store.js';
import { W, H } from '../util/screen.js';

const DISCOVER = 'https://discover.provider.plex.tv';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const VIEWS = ['List', 'Grid'];
const PAGE = 1000;       // history entries per request
const MOST = 20000;      // and no more than this many
// As the library's List view: 150-high rows 40 apart, the focused row second
// from the top, a card behind it.
const ROW = 150;         // a diary row's height
const STEP = ROW + 40;   // from one row to the next
const TOP = 310;         // where the list starts (under the top bar + Diary header)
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

// The films on the server by their Plex guid (plex://movie/…): one listing per
// movie library (a couple of thousand films in about a second), kept 10 minutes.
async function libraryByGuid(server) {
  const out = new Map();
  if (!server) return out;
  const secs = ((await server.get('/library/sections', {}, { maxAge: 600000 }).catch(() => ({}))).Directory || []).filter(d => d.type === 'movie');
  for (const d of secs) {
    const mc = await server.get('/library/sections/' + d.key + '/all', { type: 1 }, { maxAge: 600000 }).catch(() => ({}));
    (mc.Metadata || []).forEach(m => { if (m.guid && !out.has(m.guid)) out.set(m.guid, m); });
  }
  return out;
}

// mine: your own diary, from your plex.tv account (Just me).
// accountID: whose diary in the server's history (Insights' Just me account); none, everyone's.
// from: since when (unix seconds; 0 all time), period its name (Insights' period).
export function DiaryScreen({ mine = false, accountID = null, accountIDs = null, media = 'all', from = 0, period = '', openItem, openRemote, embedded = false, onTop = null } = {}) {
  const hasMedia = type => (type === 'movie' || type === 'episode' || type === 'track') && (media === 'all' || (Array.isArray(media) && media.includes(type)));
  const moviesOnly = Array.isArray(media) && media.length === 1 && media[0] === 'movie';
  // A title in the library: its page. One that's gone: its Details and request page.
  const go = item => {
    if (!item) return;
    if (item.ratingKey) { if (openItem) openItem(item); }
    else if (item.guid && openRemote) openRemote(Object.assign({ type: 'movie' }, item));
  };
  const el = h('div', embedded ? 'diary diary-embed' : 'screen diary');
  const bar = embedded ? null : TopNav(el, { current: 'insights' });
  const head = h('div', embedded ? 'diary-subhead' : 'lib-head under-bar', el);
  if (!embedded) {
    h('h1', 'lib-title', head).textContent = 'Diary';
    if (period) h('div', 'lib-count diary-period', head).textContent = period;
  }
  const count = h('div', 'lib-count', head);
  const tabs = h('div', 'diary-tabs', head);
  const tabEls = VIEWS.map(v => { const t = h('div', 'ins-chip', tabs); t.textContent = v; return t; });
  const note = h('div', 'ins-note diary-note', el);
  // Grid: the focused film above the grid, as in a library's grid.
  const focusEl = h('div', 'lib-focus diary-focus', el);
  const listEl = h('div', 'diary-list', el);
  const colsEl = h('div', 'diary-cols', listEl);
  ['Month', 'Day', moviesOnly ? 'Film' : 'Title', 'Watched by'].forEach(t => { h('span', '', colsEl).textContent = t; });
  // The rows slide under a fade below the column names.
  const clip = h('div', 'diary-clip', listEl);
  const track = h('div', 'diary-track', clip);

  let view = 0;
  let inTabs = false;
  let inBar = false;
  let alive = true;
  let entries = [];      // each viewing, newest first: { item, at, again }
  let films = [];        // each film once, last watched first
  const accountPlays = []; // from your plex.tv account (loadAccount): what changing a viewing edits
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
    const who = h('div', 'diary-who', r);
    pool.push({ r, month, mName, mYear, day, ph, img, title, year, who, again, at: -1 });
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
      const it = e.item;
      const thumb = it.type === 'episode' ? (it.grandparentThumb || it.parentThumb || it.thumb)
        : it.type === 'track' ? (it.parentThumb || it.thumb || it.grandparentThumb)
        : it.thumb;
      const titleText = it.type === 'episode' && it.grandparentTitle ? it.grandparentTitle + ' — ' + (it.title || '') : (it.title || '');
      const subText = it.type === 'episode'
        ? [it.parentIndex != null && it.index != null ? 'S' + String(it.parentIndex).padStart(2, '0') + 'E' + String(it.index).padStart(2, '0') : '', it.year ? String(it.year) : ''].filter(Boolean).join('  ·  ')
        : it.type === 'track'
        ? [it.grandparentTitle, it.parentTitle].filter(Boolean).join('  ·  ')
        : (it.year ? String(it.year) : '');
      setText(p.ph, titleText);
      loadImage(p.img, thumb ? session.server.image(thumb, 150, 225) : '');
      setText(p.title, titleText);
      setText(p.year, subText);
      setText(p.who, e.who || '');
      p.again.style.display = e.again ? '' : 'none';
    }
  }

  function makeGrid() {
    const cols = 9;
    const gapX = 30;
    const w = Math.floor((W - 204 - gapX * (cols - 1)) / cols);
    grid = new Grid({
      cols, kind: 'grid', size: { w, h: Math.round(w * 1.5) }, gapX, gapY: 40, captionH: 64,
      top: TOP - 40, height: H - TOP + 40, total: films.length,
      getItem: i => films[i],
      onFocus: item => showFocus(item),
      onSelect: go,
      onNeed: () => {},
    });
    grid.el.classList.add('diary-grid');
    el.appendChild(grid.el);
  }

  function showFocus(item) {
    if (!item) { setFocusLine(focusEl, ''); return; }
    // As a List row: title, year, then the day it was last watched.
    const d = item.watchedAt ? new Date(item.watchedAt * 1000) : null;
    setFocusLine(focusEl, item.title, [item.year ? String(item.year) : '', d ? 'Watched ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() : ''].filter(Boolean).join('  ·  '));
  }

  function render() {
    tabEls.forEach((t, i) => { toggleClass(t, 'on', i === view); toggleClass(t, 'focus', inTabs && i === view); });
    listEl.style.display = view === 0 && entries.length ? '' : 'none';
    if (view === 1 && !grid && films.length) makeGrid();
    if (grid) grid.el.style.display = view === 1 ? '' : 'none';
    focusEl.style.display = view === 1 && grid ? '' : 'none';
    if (view === 1 && grid) showFocus(grid.current());
    toggleClass(el, 'in-tabs', inTabs);
    setText(count, view === 0 ? plural(entries.length, 'play', 'plays') : plural(films.length, moviesOnly ? 'film' : 'title', moviesOnly ? 'films' : 'titles'));
    if (view === 0) renderList();
    else if (grid) grid.refresh();
  }
  const plural = (n, one, many) => (n ? n + ' ' + (n === 1 ? one : many) : '');

  async function load() {
    if (mine && moviesOnly && session.user && session.user.uuid) {
      try { await loadAccount(); return; } catch (e) {
        if (!alive) return;
        error('diary: plex.tv watch history failed, using the server\'s', e);
      }
    }
    await loadServer();
  }

  // From your plex.tv account: a page of 100 at a time, shown as they come.
  async function loadAccount() {
    setText(note, 'Reading your watch history…');
    const lib = await libraryByGuid(session.server);
    if (!alive) return;
    const gone = new Map();   // discover id → the film, for those not on the server
    const plays = accountPlays; // newest first: { item, at, id (its history entry) }
    let after = null;
    let done = false;
    for (let n = 0; !done && n < MOST; n += 100) {
      const page = await watchHistory(after);
      if (!alive) return;
      for (const p of page.plays) {
        if (p.at < from) { done = true; break; } // newest first: the rest is older still
        if (p.item.type !== 'MOVIE') continue;
        const guid = 'plex://movie/' + p.item.id;
        let item = lib.get(guid) || gone.get(p.item.id);
        if (!item) {
          item = { type: 'movie', title: p.item.title, year: p.item.year, thumb: p.item.poster, guid };
          gone.set(p.item.id, item);
        }
        const myName = (session.user && session.user.title) || 'Me';
        plays.push({ item, at: p.at, id: p.id, who: myName, accountID: 'me' });
      }
      after = page.next;
      if (!after) done = true;
      if (plays.length) { setEntries(plays); setText(note, ''); render(); }
    }
    if (!plays.length) { setText(note, from ? 'No films watched in this time.' : 'No films in your watch history yet.'); return; }
    // The ratings of films gone from the server, kept in plex.tv.
    const rated = await discoverRatings([...gone.keys()]).catch(() => ({}));
    if (!alive) return;
    gone.forEach((m, id) => { m.userRating = rated[id]; });
    setEntries(plays);
    render();
    // Plex has no poster for some (old films): Seerr's, remembered (diaryCatalogue).
    const bare = [...gone.entries()].filter(([, m]) => !m.thumb);
    let next = 0;
    const worker = async () => {
      while (next < bare.length) {
        const [id, m] = bare[next++];
        const key = 'plex:' + id;
        if (!catalogue.has(key)) { const t = await seerrPoster(m.title, m.year); if (t) catalogue.set(key, { thumb: t }); }
        m.thumb = (catalogue.get(key) || {}).thumb || '';
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (!alive || !bare.length) return;
    saveCatalogue();
    setEntries(plays);
    render();
  }

  async function loadServer() {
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
        const allowed = accountIDs ? new Set(accountIDs) : null;
        plays = plays.concat(got.filter(p => hasMedia(p.type) && p.viewedAt >= from && (!allowed || allowed.has(String(p.accountID)))));
        // Newest first: past the period's start, the rest is older still.
        if (got.length < PAGE || (got.length && got[got.length - 1].viewedAt < from)) break;
      }
      if (!plays.length) { setText(note, from ? 'Nothing played in this time.' : 'Nothing in the watch history yet.'); return; }
      const accts = {};
      (((await server.get('/accounts').catch(() => ({}))).Account) || []).forEach(a => { accts[String(a.id)] = a.name || 'Someone'; });
      if (!alive) return;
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
      build(plays, details, found, accts);
      setText(note, '');
      render();
      Object.assign(found, await findAgain(lost, server));
      if (!alive) return;
      build(plays, details, found, accts);
      render();
      // Gone from the library: its poster and year from Plex's catalogue.
      Object.assign(found, await fromCatalogue(lost.filter(p => !found[lostKey(p)])));
      if (!alive) return;
      // Their ratings, kept in plex.tv (not on your server).
      const gone = Object.values(found).filter(m => !m.ratingKey && discoverId(m));
      const rated = await discoverRatings([...new Set(gone.map(discoverId))]).catch(() => ({}));
      gone.forEach(m => { m.userRating = rated[discoverId(m)]; });
      if (!alive) return;
      build(plays, details, found, accts);
      render();
    } catch (e) {
      error('diary failed', e);
      setText(note, 'Couldn\'t read the watch history.');
    }
  }

  // Oldest first to know which were seen before, then newest first. A film
  // not found keeps what the history says (not openable).
  function build(plays, details, found, accts) {
    setEntries(plays.map(p => {
      const k = keyOf(p.ratingKey || p.key);
      const aid = p.accountID != null ? String(p.accountID) : '';
      return {
        item: details[k] || found[lostKey(p)] || { title: p.title, year: yearOf(p), thumb: p.thumb },
        at: p.viewedAt,
        accountID: aid,
        who: accts[aid] || 'Someone',
      };
    }));
  }

  // list: each viewing, newest first ({ item, at, id, who, accountID }).
  function setEntries(list) {
    const seen = new Set();
    entries = list.slice().reverse().map(p => {
      const id = p.item.guid || p.item.ratingKey || p.item.title;
      const seenKey = (p.accountID || p.who || '') + '|' + id;
      const e = { item: p.item, at: p.at, id: p.id, who: p.who, accountID: p.accountID, again: seen.has(seenKey) };
      seen.add(seenKey);
      return e;
    }).reverse();
    const once = new Set();
    films = entries.filter(e => {
      const id = e.item.guid || e.item.ratingKey || e.item.title;
      if (once.has(id)) return false;
      once.add(id);
      return true;
    }).map(e => Object.assign({}, e.item, { sub: stars(e.item.userRating), watchedAt: e.at }));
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

  // Hold OK on a viewing from your plex.tv account: rate, change its day, or
  // take it out (the film unwatched when it was its only one). Otherwise: rate.
  function viewingMenu(e) {
    if (!e) return;
    if (!e.id) { rate(e.item); return; }
    const sub = e.item.year ? String(e.item.year) : '';
    showMenu({ title: e.item.title || '', subtitle: sub, items: [
      { icon: icons.star, label: 'Rate\u2026', run: () => rate(e.item) },
      { icon: icons.clockIcon, label: 'Change date\u2026', run: () => showDatePick({
        title: 'Watched ' + (e.item.title || ''), subtitle: 'Which day?', value: new Date(e.at * 1000), oldest: earliestFor(e.item.year),
        onSave: when => {
          const at = Math.floor(when.getTime() / 1000);
          setActivityDate(e.id, at).then(() => {
            const p = accountPlays.find(x => x.id === e.id);
            if (p) p.at = at;
            accountPlays.sort((a, b) => b.at - a.at);
            setEntries(accountPlays.filter(x => x.at >= from));
            index = Math.max(0, entries.findIndex(x => x.id === e.id));
            render();
          }, err => error('date change failed', err));
        },
      }) },
      { icon: icons.close, label: 'Remove from Diary', run: () => removeViewing(e) },
    ] });
  }

  function removeViewing(e) {
    showMenu({ title: 'Remove ' + (e.item.title || 'it') + '?', subtitle: 'This viewing comes out of your watch history. If it was the only one, the film is marked unwatched.',
      items: [
        { label: 'Remove', run: async () => {
          try {
            await removeActivity(e.id);
            const at = accountPlays.findIndex(x => x.id === e.id);
            if (at >= 0) accountPlays.splice(at, 1);
            // Its only viewing: unwatched too (in plex.tv, and on your server when it's there).
            const did = discoverId(e.item);
            const left = did ? await playsOf(did).catch(() => [{}]) : accountPlays.filter(x => x.item === e.item);
            if (!left.length) {
              if (did) await markUnwatched(did).catch(err => error('unwatch failed', err));
              if (e.item.ratingKey) {
                await serverOf(e.item).unscrobble(e.item.ratingKey).catch(err => error('unwatch failed', err));
                e.item.viewCount = 0;
              }
            }
          } catch (err) { error('remove viewing failed', err); return; }
          if (!alive) return;
          setEntries(accountPlays.filter(x => x.at >= from));
          index = Math.max(0, Math.min(index, entries.length - 1));
          if (!entries.length) setText(note, 'No films watched in this time.');
          render();
        } },
        { label: 'Cancel', run: () => {} },
      ] });
  }

  render();
  if (bar) bar.load();
  load();

  return {
    el,
    name: 'diary',
    onShow() { if (bar) bar.show(); if (grid && view === 1) grid.refresh(); },
    focusFromTop() { inTabs = false; render(); },
    blur() { inTabs = false; renderList(); tabEls.forEach(t => toggleClass(t, 'focus', false)); },
    onKey(action) {
      if (inBar && bar) {
        if (bar.onKey(action)) return true;
        if (bar.isSide && (action === 'right' || action === 'back')) { inBar = false; bar.focus(false); render(); return true; }
        if (bar.isSide && action === 'up') { inBar = false; bar.focus(false); inTabs = true; render(); return true; }
        if (bar.isSide && action === 'down') { inBar = false; bar.focus(false); inTabs = false; render(); return true; }
        if (!bar.isSide && action === 'down') { inBar = false; bar.focus(false); inTabs = true; render(); return true; }
        return action !== 'back';
      }
      if (inTabs) {
        switch (action) {
          case 'left':
            if (view === 0 && bar && bar.isSide) { inTabs = false; inBar = true; bar.focus(true); render(); return true; }
            view = 0; render(); return true;
          case 'right': view = 1; render(); return true;
          case 'down': case 'enter': inTabs = false; render(); return true;
          case 'back': inTabs = false; render(); return true;
          case 'up':
            inTabs = false;
            if (embedded && onTop) { tabEls.forEach(t => toggleClass(t, 'focus', false)); onTop(); return true; }
            if (bar && !bar.isSide) { inBar = true; bar.focus(true); }
            render(); return true;
        }
        return true;
      }
      if (view === 1 && grid) {
        switch (action) {
          case 'left': if (!grid.move(-1, 0) && bar && bar.isSide) { inBar = true; bar.focus(true); render(); } return true;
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
        case 'menu': viewingMenu(entries[index]); return true;
      }
      return false;
    },
    destroy() { alive = false; },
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

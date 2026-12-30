// A whole library, one collection, or a library's collections as a virtualized
// poster grid, loaded page by page. ▲ from the top row reaches the toolbar
// (shuffle, unwatched filter, sort, collections); yellow cycles the sort;
// CH▲/CH▼ jump by letter (title sort) or by page.
import { h, setText, toggleClass, fitText } from '../util/dom.js';
import { setFocusLine } from '../ui/focusline.js';
import { Grid } from '../ui/grid.js';
import { KINDS } from '../ui/tile.js';
import { W, H } from '../util/screen.js';
import { useAmbience } from '../ui/backdrop.js';
import { session, serverOf, isShared } from '../session.js';
import { sectionLabel } from '../plex/shared.js';
import { prefetch } from '../ui/images.js';
import { isFast } from '../input.js';
import * as icons from '../ui/icons.js';
import { openItem, playItem, openCollection, openCollectionGroup, shuffle, itemMenu } from '../nav.js';
import { LibTabs, takeTabsFocus } from '../ui/libtabs.js';
import { TopNav, sectionBarId } from '../ui/topnav.js';
import { showMenu, showPrompt, relabel } from '../ui/menu.js';
import { editSmartCollection } from '../ui/smartedit.js';
import { isAdmin } from '../homeUsers.js';
import { error } from '../util/log.js';
import { metaLine, duration, clock } from '../util/format.js';
import * as store from '../util/store.js';
import { pref, prefsVersion, SPACING, hidesWatched, isWatched } from '../util/prefs.js';
import { onLibraryChange, onTitleChange } from '../plex/events.js';
import { cachedAwards, loadAwards, cachedCriticRating, loadCriticRating } from '../plex/discover.js';

const PAGE = 140;
// Server filters offered under Filter, in this order (unwatched has its own button;
// people/locations/labels have too many values to pick from a list).
const FILTER_KEYS = ['genre', 'style', 'mood', 'decade', 'year', 'contentRating', 'resolution', 'hdr', 'dovi', 'hdr10plus', 'atmos',
  'inProgress', 'audioLanguage', 'subtitleLanguage', 'country', 'studio', 'videoCodec', 'audioCodec', 'format', 'editionTitle'];
const MUSIC_TYPES = [
  { id: 8, label: 'Artists', noun: 'artists' },
  { id: 9, label: 'Albums', noun: 'albums' },
  { id: 10, label: 'Tracks', noun: 'tracks' },
];
const SORTS = [
  { id: 'titleSort', label: 'A–Z' },
  { id: 'addedAt:desc', label: 'Recently added' },
  { id: 'originallyAvailableAt:desc', label: 'Release date' },
  { id: 'audienceRating:desc', label: 'Rating' },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtDate(d) {
  return d && !isNaN(d) ? d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() : '';
}

function fmtBytes(n) {
  if (!n) return '';
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
  return Math.round(n / 1048576) + ' MB';
}

// The value a library is sorted by, shown under each poster whenever the sort
// isn't A–Z (or Random). Returns null to keep the tile's usual subtitle.
// The icon for a sort: the field it sorts by. Awards is an Oscar for films, an Emmy for shows.
const SORT_ICONS = {
  titleSort: icons.textSize,
  originallyAvailableAt: icons.calendar,
  year: icons.calendar,
  rating: icons.star,
  audienceRating: icons.people,
  userRating: icons.star,
  duration: icons.clockIcon,
  addedAt: icons.plusCircle,
  updatedAt: icons.restart,
  lastViewedAt: icons.clockIcon,
  viewCount: icons.play,
  mediaHeight: icons.tv,
  mediaSize: icons.film,
  mediaBitrate: icons.film,
  random: icons.shuffle,
};
function sortIcon(key, movieLibrary) {
  const base = String(key || '').split(':')[0];
  if (base === 'awards') return movieLibrary ? icons.statuetteMono : icons.emmyMono;
  return SORT_ICONS[base] || icons.sort;
}

function sortMetric(item, sortKey) {
  const key = String(sortKey || '').split(':')[0];
  if (!key || key === 'titleSort' || key === 'random') return null;
  const media = (item.Media || [])[0];
  switch (key) {
    case 'originallyAvailableAt': {
      if (item.originallyAvailableAt) {
        const p = String(item.originallyAvailableAt).split('-');
        if (p.length === 3) return fmtDate(new Date(+p[0], +p[1] - 1, +p[2]));
      }
      return item.year ? String(item.year) : '';
    }
    case 'year': return item.year ? String(item.year) : '';
    case 'duration': return item.duration ? (item.type === 'track' ? clock(item.duration) : duration(item.duration)) : '';
    case 'addedAt': return item.addedAt ? fmtDate(new Date(item.addedAt * 1000)) : '';
    case 'updatedAt': return item.updatedAt ? fmtDate(new Date(item.updatedAt * 1000)) : '';
    case 'audienceRating': return item.audienceRating != null ? Number(item.audienceRating).toFixed(1) : '';
    case 'rating': return item.rating != null ? (/rottentomatoes/i.test(item.ratingImage || '') ? Math.round(Number(item.rating) * 10) + '%' : Number(item.rating).toFixed(1)) : (item.sub || '');
    case 'userRating': return item.userRating != null ? (item.userRating / 2).toFixed(1).replace(/\.0$/, '') + ' ★' : 'Unrated';
    case 'viewCount': return item.viewCount ? item.viewCount + (item.viewCount === 1 ? ' play' : ' plays') : '0 plays';
    case 'unwatchedLeafCount': return item.leafCount != null ? Math.max(0, item.leafCount - (item.viewedLeafCount || 0)) + ' unwatched' : '';
    case 'leafCount': return item.leafCount ? item.leafCount + (item.type === 'show' ? ' episodes' : ' tracks') : '';
    case 'mediaSize': {
      const bytes = media && (media.Part || []).reduce((s, p) => s + (p.size || 0), 0);
      return fmtBytes(bytes);
    }
    case 'mediaBitrate': {
      const kbps = media && media.bitrate;
      return kbps ? (kbps >= 1000 ? (kbps / 1000).toFixed(1) + ' Mbps' : kbps + ' kbps') : '';
    }
    case 'mediaHeight': return media && media.videoResolution ? String(media.videoResolution).toUpperCase() : '';
    case 'contentRating': return item.contentRating || '';
    case 'studio': return item.studio || '';
  }
  return null;
}

// filter: start filtered ({ key, value, label }), e.g. a genre from Genres.
// tabs: the library's tabs across the top (ui/libtabs.js).
// group: { key, title }, the collections with that label (a group in Collections).
export function LibraryScreen(section, { collection = null, collections = false, group = null, filter: startFilter = null, tabs: withTabs = false } = {}) {
  const el = h('div', 'screen library');
  const ambience = useAmbience();
  // The library's own server, and its settings kept apart from a library with
  // the same number on another server.
  const srv = serverOf(section);
  const sk = isShared(section) ? srv.id + ':' + section.key : section.key;
  // In someone else's library every title is theirs: no owner on each tile.
  if (isShared(section)) el.classList.add('shared-lib');
  const topBar = withTabs && !collection ? TopNav(el, { current: sectionBarId(section) }) : null;
  if (topBar) el.classList.add('has-bar');
  const head = h('header', 'lib-head' + (topBar ? ' under-bar' : ''), el);
  // The tabs and the toolbar are one row: ◀▶ along both.
  const libTabs = withTabs && !collection ? LibTabs(head, section, collections ? 'collections' : 'library', {
    onLeft: () => { if (topBar && topBar.isSide) { zone = 'bar'; renderZone(); } },
    onRight: () => { if (tools.length) { zone = 'tools'; toolIndex = 0; renderZone(); } },
  }) : null;
  if (topBar) topBar.load();
  const titleEl = libTabs ? null : h('h1', 'lib-title', head);
  if (libTabs) {
    // The library's icon and its tabs.
  } else if (collection || collections || group) {
    titleEl.textContent = collection ? collection.title : sectionLabel(section) + ' · ' + (group ? group.title : 'Collections');
  } else {
    // A whole library: its kind's icon (film strip / TV), as in Plex. The
    // toolbar leaves no room for a long library name.
    titleEl.classList.add('lib-icon');
    head.classList.add('lib-head-icon');
    titleEl.innerHTML = section.type === 'show' ? icons.tv : section.type === 'artist' ? icons.music : icons.film;
  }
  const count = h('div', 'lib-count', head);
  const toolsEl = h('div', 'lib-tools', head);
  // Nothing to show (no collections yet, or a filter that matches nothing):
  // a line in place of the grid, and the focus on the toolbar.
  const emptyEl = h('div', 'lib-empty-msg', el);
  const focusInfo = h('div', 'lib-focus', el);
  const hint = h('div', 'lib-hint', el);
  // A–Z on the right for a long list sorted by title: ▶ from the last column
  // reaches it, ▲▼ jump to the first title under each letter.
  const rail = h('div', 'lib-rail', el);
  let railSpans = [];
  let letterIndex = 0;

  const whole = !collection && !collections && !group;
  const collectionList = collections || !!group;
  const music = section.type === 'artist';
  const movies = section.type === 'movie';
  let musicType = music && whole && !startFilter ? (store.get('musicType:' + sk, 8) || 8) : 8;
  const musicKind = () => MUSIC_TYPES.find(t => t.id === musicType) || MUSIC_TYPES[0];
  const noun = () => (collectionList ? 'collections' : music ? musicKind().noun : movies ? 'movies' : 'shows');
  // The sort as Plex takes it ("titleSort", "audienceRating:desc", "random")
  // and its name; a whole library remembers it.
  const savedSort = whole && !startFilter ? store.get('sort:' + sk, null) : null;
  // A "Date viewed" sort saved before it was removed falls back to A–Z.
  const keptSort = savedSort && !/^lastViewedAt/.test(savedSort.key) ? savedSort : null;
  let sort = keptSort ? keptSort.key : 'titleSort';
  let sortLabel = keptSort ? keptSort.label : 'A–Z';
  let serverSorts = null;
  // Settings → Hide watched → Everywhere: a library opens on Unwatched (it can still be turned off).
  let unwatched = whole && !music && (hidesWatched() || !!store.get('unwatched:' + sk, false));
  // Active filters, by Plex filter key: { value, label, neg }. A screen opened
  // on a filter (a genre from Genres) starts with just that one and doesn't
  // remember changes; a whole library remembers its filters.
  const remember = whole && !startFilter;
  let filters = startFilter ? { [startFilter.key]: { value: startFilter.value, label: startFilter.label } }
    : remember ? store.get('filters:' + sk, {}) || {} : {};
  let view = (whole && store.get('view:' + sk)) || pref('libraryView');
  const listView = () => view === 'list' && !collections;
  let pages = new Map();     // page -> 'loading' | true
  let items = [];
  let letters = [];          // [{ title: 'A', start: 0 }]
  let generation = 0;
  let zone = (libTabs && takeTabsFocus()) ? 'tabs' : 'grid';
  let tabsFromTools = false; // ◀ from the first tool lands on the last tab
  let tools = [];
  let toolIndex = 0;

  const type = () => (music ? musicType : movies ? 1 : 2);

  // Library pages drop "CH ▲▼ Jump" and put the count beside the filter
  // buttons in renderTools().

  // Still too wide (a long count, Filters (3)…): the tabs and tools tighten.
  function fitHead() {
    if (!libTabs) return;
    head.classList.remove('lib-tight');
    if (head.scrollWidth > head.clientWidth + 1) head.classList.add('lib-tight');
  }

  // Columns and gaps from Settings → Library; list view is one wide column,
  // its rows 40 apart: room for the focused row's card (it reaches 14 past).
  function gridShape() {
    if (listView()) return { cols: 1, kind: 'list', size: KINDS.list, gapX: 0, gapY: 40, captionH: 0 };
    const cols = pref('libraryDensity') || 7;
    const gapX = SPACING[pref('gridSpacing')] || SPACING.normal;
    const w = Math.floor((W - 204 - gapX * (cols - 1)) / cols); // 102px margin each side, clear of the A–Z rail
    return { cols, kind: 'grid', size: { w, h: music ? w : Math.round(w * 1.5) }, gapX, gapY: Math.round(gapX * 0.7), captionH: 70 };
  }

  let ready = false;
  let ambTimer = 0; // the backdrop's colours, held back while the focus races
  const gridTop = 200;
  let grid = makeGrid(gridShape());
  let builtWith = prefsVersion();
  function makeGrid(shape) {
    ready = false;
    const g = new Grid(Object.assign({}, shape, {
      top: gridTop, height: H - gridTop, total: 0,
    getItem: i => items[i],
    onFocus: (item, index) => {
      // Warm posters for the row just past the recycled pool.
      if (!isFast()) {
        const start = (Math.floor(index / grid.cols) + grid.poolRows - 1) * grid.cols;
        for (let i = start; i < start + grid.cols; i++) {
          if (items[i]) prefetch(srv.image(items[i].thumb, grid.size.w, grid.size.h));
        }
      }
      lightRail();
      if (!item) { setFocusLine(focusInfo, ''); return; }
      setFocusLine(focusInfo, item.title, item.type === 'collectionGroup' ? item.childCount + ' collections' : item.type === 'collection' ? (item.childCount || 0) + ' ' + (item.subtype === 'show' ? 'shows' : 'movies') : metaLine(item, { year: false, seasons: false }));
      // Held a rush down a long list: the colours come once it settles (a
      // change every step repaints the backdrop mid-scroll).
      clearTimeout(ambTimer);
      if (isFast()) ambTimer = setTimeout(() => { ambTimer = 0; ambience.set(item.UltraBlurColors); }, 200);
      else ambience.set(item.UltraBlurColors);
    },
    onSelect: item => (item.type === 'collectionGroup' ? openCollectionGroup(section, { key: item.key, title: item.title })
      : item.type === 'collection' ? openCollection(item, section) : openItem(item)),
    onNeed: (start, end) => {
      // The grid asks once while it's being built; reload() below loads page 0.
      if (!ready) return;
      for (let p = Math.floor(start / PAGE); p <= Math.floor(end / PAGE); p++) loadPage(p);
    },
    }));
    ready = true;
    return g;
  }
  el.appendChild(grid.el);

  // A new shape (Settings changed, or the List/Grid button): swap in a new grid
  // over the same items, keeping the focused title.
  function rebuildGrid(refetch) {
    const index = grid.index;
    const total = grid.total;
    el.removeChild(grid.el);
    grid = makeGrid(gridShape());
    builtWith = prefsVersion();
    el.insertBefore(grid.el, focusInfo);
    if (refetch) { reload(); return; }
    grid.setTotal(total);
    grid.focusIndex(index);
  }

  // Filters as Plex query parameters ("key!" negates).
  function filterQuery() {
    const q = {};
    for (const k in filters) {
      if (k === 'duplicates' || k === 'title') continue; // matched client-side
      const v = String(filters[k].value);
      // A comparison in the value ("<<5400000"): Plex has it in the key (duration<<=5400000).
      if (/^(<<|>>)/.test(v)) q[k + v.slice(0, 2)] = v.slice(2);
      else q[k + (filters[k].neg ? '!' : '')] = filters[k].value;
    }
    return q;
  }
  const titleMatch = () => {
    const needle = filters.title && String(filters.title.value || '').trim().toLowerCase();
    return needle ? it => String(it.title || '').toLowerCase().indexOf(needle) >= 0 : null;
  };
  const filterLabels = () => Object.keys(filters).map(k => filters[k].label).join(', ');
  function countText(total) {
    const labels = filterLabels();
    const n = noun();
    return total + ' ' + (unwatched ? 'unwatched ' : '') + (total === 1 ? n.replace(/s$/, '') : n) + (labels ? '  ·  ' + labels : '');
  }

  // Each label on two or more of the library's collections, as a tile: the
  // first four posters 2×2 (ui/tile.js). Plex has no collections in
  // collections; this is J-FLIX's (labels set with Group… or in Plex Web).
  async function collectionGroups() {
    const server = srv;
    const labels = await server.collectionLabels(section.key).catch(() => []);
    const out = [];
    for (const l of labels) {
      const cols = await server.labelledCollections(section.key, l.key).catch(() => []);
      if (cols.length < 2) continue;
      out.push({
        members: cols.map(c => c.ratingKey),
        tile: { ratingKey: 'group:' + l.key, type: 'collectionGroup', key: l.key, title: l.title, thumb: cols[0].thumb, art: cols[0].art,
          groupThumbs: cols.slice(0, 4).map(c => c.thumb).filter(Boolean), childCount: cols.length, summary: cols.map(c => c.title).join(', ') },
      });
    }
    return out.sort((a, b) => a.tile.title.localeCompare(b.tile.title));
  }

  function fetchPage(start, size) {
    const server = srv;
    // Hiding watched ones in a collection: all of it at once, without them (no pages).
    if (collection && hidesWatched()) {
      if (start > 0) return Promise.resolve({ total: items.length, items: [] });
      return server.collectionItems(collection.ratingKey, 0, 2000).then(r => {
        const left = r.items.filter(m => !isWatched(m));
        return { total: left.length, items: left };
      });
    }
    if (collection) return server.collectionItems(collection.ratingKey, start, size);
    // Collections don't say which library they're in; shelves need it.
    const inSection = c => Object.assign({ librarySectionID: section.key }, c);
    if (group) {
      if (start > 0) return Promise.resolve({ total: items.length, items: [] });
      return server.labelledCollections(section.key, group.key).then(list => ({ total: list.length, items: list.map(inSection) }));
    }
    // Collections that share a label go into one tile for it, first (once
    // two do): all of them at once, to group them.
    if (collections) {
      if (start > 0) return Promise.resolve({ total: items.length, items: [] });
      return Promise.all([server.collections(section.key, 0, 2000), collectionGroups()]).then(([r, groups]) => {
        const grouped = {};
        groups.forEach(g => g.members.forEach(k => { grouped[k] = true; }));
        const list = groups.map(g => g.tile).concat(r.items.filter(c => !grouped[c.ratingKey]).map(inSection));
        return { total: list.length, items: list };
      });
    }
    if (collections) return server.collections(section.key, start, size).then(r => Object.assign(r, { items: r.items.map(c => Object.assign({ librarySectionID: section.key }, c)) }));
    if (sort === 'awards' || sort === 'awards:desc') {
      if (start > 0) return Promise.resolve({ total: items.length, items: [] });
      const gen = generation;
      const desc = sort === 'awards:desc';
      return server.items(section.key, 0, 2000, { sort: 'titleSort', type: type(), unwatched, query: filterQuery(), summary: listView() }).then(r => {
        if (gen !== generation) return { total: 0, items: [] };
        const tm = titleMatch();
        const list = tm ? (r.items || []).filter(tm) : (r.items || []);
        const scores = new Map();
        const labels = new Map();
        const scoreOf = a => (a ? (a.wins || 0) * 1000 + (a.nominations || 0) : 0);
        const labelOf = a => (!a ? '' : a.wins ? a.wins + (a.wins === 1 ? ' win' : ' wins') : a.nominations + ' nom.');
        const missing = [];
        list.forEach(it => {
          const cached = cachedAwards(it);
          if (cached !== undefined) {
            scores.set(it, scoreOf(cached));
            labels.set(it, labelOf(cached));
          } else {
            scores.set(it, 0);
            labels.set(it, '');
            missing.push(it);
          }
        });
        const sortList = () => {
          list.sort((a, b) => {
            const sa = scores.get(a) || 0, sb = scores.get(b) || 0;
            if (sa !== sb) return desc ? sb - sa : sa - sb;
            return (a.title || '').localeCompare(b.title || '');
          });
          return list.map(it => { const s = labels.get(it); return s ? Object.assign({}, it, { sub: s }) : it; });
        };
        const initial = sortList();
        if (missing.length) {
          let done = 0, idx = 0;
          const total = list.length;
          const apply = () => {
            if (gen !== generation) return;
            const sorted = sortList();
            sorted.forEach((it, i) => { items[i] = it; });
            grid.refresh();
            setText(count, done < missing.length ? 'Checking awards… ' + (total - missing.length + done) + ' / ' + total : countText(total));
          };
          const worker = async () => {
            while (idx < missing.length && gen === generation) {
              const it = missing[idx++];
              const a = await loadAwards(it).catch(() => null);
              scores.set(it, scoreOf(a));
              labels.set(it, labelOf(a));
              done++;
              if (done % 24 === 0 || done === missing.length) apply();
            }
          };
          setText(count, 'Checking awards… ' + (total - missing.length) + ' / ' + total);
          Promise.all(Array.from({ length: Math.min(10, missing.length) }, worker));
        }
        return { total: initial.length, items: initial };
      });
    }
    if (!music && String(sort || '').split(':')[0] === 'rating') {
      if (start > 0) return Promise.resolve({ total: items.length, items: [] });
      const gen = generation;
      const desc = /:desc\b/.test(sort);
      return server.items(section.key, 0, 2000, { sort: 'titleSort', type: type(), unwatched, query: filterQuery(), summary: listView() }).then(r => {
        if (gen !== generation) return { total: 0, items: [] };
        const tm = titleMatch();
        const list = tm ? (r.items || []).filter(tm) : (r.items || []);
        const scores = new Map();
        const missing = [];
        list.forEach(it => {
          if (it.rating > 0) {
            scores.set(it, Number(it.rating));
          } else {
            const cached = cachedCriticRating(it);
            if (cached !== undefined) scores.set(it, cached || 0);
            else { scores.set(it, 0); missing.push(it); }
          }
        });
        const sortList = () => {
          list.sort((a, b) => {
            const sa = scores.get(a) || 0, sb = scores.get(b) || 0;
            if ((sa > 0) !== (sb > 0)) return sa > 0 ? -1 : 1; // unrated always last
            if (sa !== sb) return desc ? sb - sa : sa - sb;
            return (a.title || '').localeCompare(b.title || '');
          });
          return list.map(it => {
            const s = scores.get(it) || 0;
            return s > 0 ? Object.assign({}, it, { sub: Math.round(s * 10) + '%' }) : it;
          });
        };
        const initial = sortList();
        if (missing.length) {
          let done = 0, idx = 0;
          const total = list.length;
          const apply = () => {
            if (gen !== generation) return;
            const sorted = sortList();
            sorted.forEach((it, i) => { items[i] = it; });
            grid.refresh();
            setText(count, done < missing.length ? 'Checking ratings… ' + (total - missing.length + done) + ' / ' + total : countText(total));
          };
          const worker = async () => {
            while (idx < missing.length && gen === generation) {
              const it = missing[idx++];
              const c = await loadCriticRating(it).catch(() => null);
              scores.set(it, c || 0);
              done++;
              if (done % 24 === 0 || done === missing.length) apply();
            }
          };
          setText(count, 'Checking ratings… ' + (total - missing.length) + ' / ' + total);
          Promise.all(Array.from({ length: Math.min(10, missing.length) }, worker));
        }
        return { total: initial.length, items: initial };
      });
    }
    if ((music && filters.duplicates) || filters.title) {
      if (start > 0) return Promise.resolve({ total: items.length, items: [] });
      const gen = generation;
      const q = filterQuery();
      const tm = titleMatch();
      const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const dupId = it => (musicType === 8 ? norm(it.title)
        : musicType === 9 ? norm(it.parentTitle) + '\0' + norm(it.title) + '\0' + (it.year || '')
        : norm(it.grandparentTitle) + '\0' + norm(it.parentTitle) + '\0' + norm(it.title));
      return (async () => {
        let all = [];
        let offset = 0, total = 1;
        while (offset < total) {
          const r = await server.items(section.key, offset, 2000, { sort, type: type(), unwatched, query: q, summary: listView() });
          if (gen !== generation) return { total: 0, items: [] };
          const batch = r.items || [];
          all.push(...batch);
          total = r.total || all.length;
          if (!batch.length) break;
          offset += batch.length;
        }
        if (tm) all = all.filter(tm);
        if (music && filters.duplicates) {
          const counts = new Map();
          all.forEach(it => { const k = dupId(it); counts.set(k, (counts.get(k) || 0) + 1); });
          all = all.filter(it => counts.get(dupId(it)) > 1 || (it.Media && it.Media.length > 1));
        }
        return { total: all.length, items: all };
      })();
    }
    return server.items(section.key, start, size, { sort, type: type(), unwatched, query: filterQuery(), summary: listView() });
  }

  async function loadPage(p) {
    await 0; // asked for while the grid is being made (its first range): let it exist first
    if (pages.has(p)) return;
    if (grid.total && p * PAGE >= grid.total) return;
    pages.set(p, 'loading');
    const gen = generation;
    try {
      const res = await fetchPage(p * PAGE, PAGE);
      if (gen !== generation) return;
      res.items.forEach((it, i) => {
        const sub = whole ? sortMetric(it, sort) : null;
        items[p * PAGE + i] = sub != null ? Object.assign({}, it, { sub }) : it;
      });
      pages.set(p, true);
      if (grid.total !== res.total) {
        grid.setTotal(res.total);
        setText(count, countText(res.total));
        if (letters.length) buildRail(); // the rail waits for a long enough list
      } else {
        grid.refresh();
      }
      if (p === 0 && res.items[0]) grid.onFocus(grid.current());
      if (p === 0) showEmpty(!res.total);
    } catch (e) {
      pages.delete(p);
      error('library page failed', section.title, p, e);
    }
  }

  let guessedEmpty = false;
  function showEmpty(on) {
    toggleClass(el, 'lib-empty', on);
    if (!on) {
      setText(emptyEl, '');
      // Guessed empty, but it isn't: back to the grid.
      if (guessedEmpty && zone === 'tools') { zone = 'grid'; renderZone(); }
      guessedEmpty = false;
      return;
    }
    setText(count, countText(0));
    const make = tools.findIndex(t => t.make);
    setText(emptyEl, collections ? 'No collections in ' + section.title + ' yet.' + (make >= 0 ? ' Make one with New smart collection.' : '')
      : group ? 'No collections here.' : 'No ' + noun() + (filterLabels() || unwatched ? ' match.' : ' here yet.'));
    if (tools.length && zone === 'grid') {
      zone = 'tools';
      toolIndex = make >= 0 ? make : 0;
      renderZone();
    }
  }

  async function loadLetters() {
    letters = [];
    if (!whole || sort !== 'titleSort') return;
    const gen = generation;
    try {
      const mc = await srv.get('/library/sections/' + section.key + '/firstCharacter', Object.assign({ type: type(), unwatched: unwatched ? 1 : undefined }, filterQuery()));
      if (gen !== generation) return;
      let start = 0;
      letters = (mc.Directory || []).map(d => {
        const l = { title: d.title, start };
        start += d.size;
        return l;
      });
    } catch (e) { /* letter jump just won't work */ }
    buildRail();
  }

  // Only worth it for a long list (Plex's firstCharacter: '#', 'A'…).
  const railOn = () => letters.length > 1 && grid.total > grid.cols * 4;

  function buildRail() {
    rail.innerHTML = '';
    railSpans = [];
    if (zone === 'letters' && !railOn()) zone = 'grid';
    toggleClass(rail, 'on', railOn());
    if (!railOn()) { renderZone(); return; }
    const step = Math.min(32, Math.floor(820 / letters.length));
    rail.style.height = (step * letters.length + 20) + 'px';
    railSpans = letters.map(l => {
      const s = h('div', 'lib-letter', rail);
      s.style.height = s.style.lineHeight = step + 'px';
      s.textContent = l.title;
      return s;
    });
    lightRail();
  }

  // The letter the focused title is under.
  function currentLetter() {
    let li = 0;
    letters.forEach((l, k) => { if (grid.index >= l.start) li = k; });
    return li;
  }

  let litSpan = null;
  function lightRail() {
    if (!railSpans.length) return;
    const s = railSpans[zone === 'letters' ? letterIndex : currentLetter()];
    if (s === litSpan) return;
    if (litSpan) litSpan.classList.remove('lit');
    if (s) s.classList.add('lit');
    litSpan = s;
  }

  function toRail() {
    if (!railOn()) return false;
    zone = 'letters';
    letterIndex = currentLetter();
    renderZone();
    return true;
  }

  function reload() {
    generation++;
    pages = new Map();
    items = [];
    letters = [];
    buildRail();
    grid.total = 0;
    grid.index = 0;
    grid.refresh();
    renderTools();
    loadPage(0);
    loadLetters();
  }

  // Quiet refresh: refetch the pages already loaded and swap them in, keeping
  // the selection on the same title even if new media shifted it. Used when
  // coming back to the grid and on a timer (Settings → Home → Auto-refresh).
  let visible = true;
  let refreshing = false;
  let refreshedAt = Date.now();
  async function softRefresh() {
    if (refreshing || !visible || document.hidden) return;
    refreshing = true;
    refreshedAt = Date.now();
    const gen = generation;
    try {
      const loaded = [...pages].filter(([, v]) => v === true).map(([p]) => p).sort((a, b) => a - b);
      if (!loaded.length) return;
      const results = await Promise.all(loaded.map(p => fetchPage(p * PAGE, PAGE).then(res => ({ p, res }))));
      if (gen !== generation) return; // sorted or filtered meanwhile
      const total = results[0].res.total;
      const focusedKey = grid.current() && grid.current().ratingKey;
      const next = [];
      results.forEach(({ p, res }) => res.items.forEach((it, i) => {
        const sub = whole ? sortMetric(it, sort) : null;
        next[p * PAGE + i] = sub != null ? Object.assign({}, it, { sub }) : it;
      }));
      // A new poster or background counts as a change too, so its tile draws again.
      const changed = total !== grid.total || next.some((it, i) => !items[i] || items[i].ratingKey !== it.ratingKey || items[i].viewCount !== it.viewCount
        || items[i].viewOffset !== it.viewOffset || items[i].thumb !== it.thumb || items[i].art !== it.art || items[i].title !== it.title);
      if (!changed) return;
      generation++; // loads still in flight were for the old list
      items = next;
      pages = new Map(loaded.map(p => [p, true]));
      if (total !== grid.total) {
        grid.setTotal(total);
        setText(count, countText(total));
        loadLetters(); // and the rail
      } else {
        grid.refresh();
      }
      const at = focusedKey ? next.findIndex(it => it && it.ratingKey === focusedKey) : -1;
      if (at >= 0 && at !== grid.index) grid.focusIndex(at);
      else grid.onFocus(grid.current(), grid.index);
    } catch (e) {
      error('library refresh failed', section.title, e);
    } finally {
      refreshing = false;
    }
  }
  const refreshTimer = setInterval(() => {
    const mins = pref('homeRefresh');
    if (mins && Date.now() - refreshedAt >= mins * 60000) softRefresh();
  }, 15000);
  const onWake = () => { if (!document.hidden && Date.now() - refreshedAt > 20000) softRefresh(); };
  document.addEventListener('visibilitychange', onWake);
  // The server says a scan finished (for this library, or unknown): refresh.
  // A title in the grid changed on the server (new artwork, edited details).
  const unwatchTitles = onTitleChange(ids => {
    if (!items.some(it => it && ids.has(String(it.ratingKey)))) return;
    if (visible) softRefresh(); else refreshedAt = 0;
  });
  const unwatch = onLibraryChange(ids => {
    if (ids.size && !ids.has(String(section.key))) return;
    if (visible) softRefresh(); else refreshedAt = 0;
  });

  // --- Toolbar ------------------------------------------------------------

  function renderTools() {
    toolsEl.innerHTML = '';
    toolsEl.appendChild(count);
    tools = [];
    const add = (icon, label, run, trail) => {
      const b = h('div', 'btn btn-sm', toolsEl);
      b.innerHTML = icon;
      h('span', '', b).textContent = label;
      if (trail) b.insertAdjacentHTML('beforeend', trail);
      tools.push({ el: b, run });
    };
    // A library's collections: admins can make a smart one (rules, like Plex Web's).
    if (collections && isAdmin()) {
      add(icons.filter, 'New smart collection', () => editSmartCollection({ section, onDone: reload }));
      tools[tools.length - 1].make = true;
    }
    if (whole) {
      if (music) add(icons.music, musicKind().label, openMusicTypes);
      const cleanLabel = sortLabel.replace(/\s*[↑↓]$/, '');
      const dirArrow = sort === 'random' ? '' : /:desc\b/.test(sort) ? icons.arrowDown : icons.arrowUp;
      add(sortIcon(sort, movies), cleanLabel, openSorts, dirArrow);
      const n = Object.keys(filters).length + (!music && unwatched ? 1 : 0);
      add(icons.filter, n ? 'Filters (' + n + ')' : 'Filter', openFilters);
      add(listView() ? icons.gridView : icons.list, listView() ? 'Grid' : 'List', () => {
        view = listView() ? 'grid' : 'list';
        store.set('view:' + sk, view);
        renderTools();
        rebuildGrid(true); // list view needs summaries
      });
    }
    toolIndex = Math.min(toolIndex, tools.length - 1);
    renderZone();
    fitHead();
  }

  function renderZone() {
    toggleClass(el, 'in-tools', zone === 'tools' || zone === 'tabs' || zone === 'bar');
    if (topBar) topBar.focus(zone === 'bar');
    if (libTabs && libTabs.active !== (zone === 'tabs')) libTabs.setActive(zone === 'tabs', tabsFromTools);
    tabsFromTools = false;
    toggleClass(el, 'in-letters', zone === 'letters');
    grid.setActive(zone === 'grid');
    lightRail();
    tools.forEach((t, i) => toggleClass(t.el, 'focus', zone === 'tools' && i === toolIndex));
  }

  function openMusicTypes() {
    showMenu({
      title: 'Browse ' + sectionLabel(section),
      anchor: tools[toolIndex] && tools[toolIndex].el,
      items: MUSIC_TYPES.map(t => ({
        icon: icons.music,
        label: t.label,
        on: t.id === musicType,
        run: () => {
          if (t.id === musicType) return;
          musicType = t.id;
          if (remember) store.set('musicType:' + sk, musicType);
          serverSorts = null;
          filterKinds = null;
          filters = {};
          if (remember) store.set('filters:' + sk, filters);
          sort = 'titleSort';
          sortLabel = 'A–Z';
          reload();
          loadSorts();
        },
      })),
    });
  }

  // Filters: Title (typed), yes/no ones cycled with ◀▶ or OK (Any, Yes, No),
  // and ones with a list of values (genre, studio…). Applied when the menu closes.
  let filterKinds = null;
  async function openFilters() {
    if (!filterKinds) {
      try {
        const mc = await srv.get('/library/sections/' + section.key + '/filters', { type: type() }, { maxAge: 600000 });
        const byKey = {};
        (mc.Directory || []).forEach(d => { byKey[d.filter] = d; });
        filterKinds = FILTER_KEYS.map(k => byKey[k]).filter(Boolean);
      } catch (e) {
        error('filters failed', e);
        filterKinds = [];
      }
    }
    let dirty = false;
    const set = (key, f) => {
      if (f) filters[key] = f; else delete filters[key];
      dirty = true;
    };
    const STATES = ['Any', 'Yes', 'No'];
    const stateOf = key => (!filters[key] ? 0 : filters[key].neg ? 2 : 1);
    const items = [{
      icon: icons.search,
      label: filters.title ? 'Title contains “' + filters.title.value + '”' : 'Title contains…',
      run: async () => {
        const text = await showPrompt({ title: 'Title contains', value: filters.title ? filters.title.value : '' });
        if (text !== null) set('title', text ? { value: text, label: '“' + text + '”' } : null);
        if (dirty) applyFilters();
        openFilters();
      },
    }];
    const FILTER_ICONS = {
      genre: icons.genres,
      year: icons.calendar,
      decade: icons.calendar,
      contentRating: icons.lock,
      country: icons.compass,
      studio: icons.film,
      editionTitle: icons.film,
      collection: icons.collection,
      director: icons.person,
      actor: icons.people,
      writer: icons.page,
      resolution: icons.tv,
      videoCodec: icons.tv,
      audioCodec: icons.audio,
      audioLanguage: icons.audio,
      subtitleLanguage: icons.subtitles,
      unwatched: icons.eyeOff,
      inProgress: icons.play,
      'rating>>': icons.star,
      'audienceRating>>': icons.people,
      'userRating>>': icons.star,
      'duration<<': icons.clockIcon,
      'duration>>': icons.clockIcon,
      'episode.resolution': icons.tv,
    };
    filterKinds.forEach(d => {
      const icon = FILTER_ICONS[d.filter] || icons.filter;
      if (d.filterType === 'boolean') {
        const it = { icon, label: '', stay: true };
        const show = () => relabel(it, d.title + '  ·  ' + STATES[stateOf(d.filter)]);
        it.adjust = dir => {
          const st = (stateOf(d.filter) + dir + 3) % 3;
          set(d.filter, st === 0 ? null : { value: 1, neg: st === 2, label: (st === 2 ? 'Not ' : '') + d.title });
          show();
        };
        it.run = () => it.adjust(1);
        show();
        items.push(it);
      } else {
        const cur = filters[d.filter];
        items.push({
          icon,
          label: d.title + (cur ? '  ·  ' + cur.label.replace(d.title + ': ', '') : ''), on: !!cur,
          run: () => pickValue(d),
        });
      }
    });
    if (!music) {
      const unwatchedItem = {
        icon: icons.eyeOff,
        label: 'Unwatched',
        on: unwatched,
        run: () => {
          unwatched = !unwatched;
          store.set('unwatched:' + sk, unwatched);
          dirty = false;
          applyFilters();
        },
      };
      const yearIdx = filterKinds.findIndex(d => d.filter === 'year');
      items.splice(yearIdx >= 0 ? yearIdx + 2 : Math.min(2, items.length), 0, unwatchedItem);
    }
    // Ratings, runtime and (TV) episode resolution, which the server's own
    // list leaves out: Plex's >>= and <<= comparisons.
    extraFilters().forEach(x => {
      const cur = filters[x.key];
      items.push({ icon: FILTER_ICONS[x.key] || icons.filter, label: x.title + (cur ? '  ·  ' + cur.label.replace(x.title + ': ', '') : ''), on: !!cur, run: () => pickExtra(x) });
    });
    // Duplicates only: movies use duplicate=1, TV uses episode.duplicate=1,
    // and music matches duplicate entries client-side (Plex leaves separate
    // album/artist/track entries unmerged).
    const dupKey = movies ? 'duplicate' : music ? 'duplicates' : 'episode.duplicate';
    items.push({
      icon: icons.collection,
      label: 'Duplicates',
      on: !!filters[dupKey],
      run: () => {
        if (filters[dupKey]) delete filters[dupKey];
        else filters[dupKey] = { value: 1, label: 'Duplicates' };
        dirty = false;
        applyFilters();
      },
    });
    // Clear all at the top, where it's quick to reach; the menu still opens on
    // Title (or the first filter in use), so OK on opening can't clear them.
    const clearable = Object.keys(filters).length > 0 || (!music && unwatched);
    if (clearable) {
      items.unshift({ icon: icons.close, label: 'Clear all filters', run: () => {
        filters = {};
        if (!music && unwatched) { unwatched = false; store.set('unwatched:' + sk, false); }
        applyFilters();
      } }, null); // runs after the menu closed
    }
    showMenu({ title: 'Filter ' + sectionLabel(section), subtitle: 'Back to apply', items, start: clearable ? 1 : 0,
      anchor: tools[toolIndex] && tools[toolIndex].el,
      onClose: () => { if (dirty) { dirty = false; applyFilters(); } } });
  }

  function extraFilters() {
    if (music) return [];
    const out = [
      { key: 'rating>>', title: 'Critic rating', values: [['6', '60% and up'], ['7', '70% and up'], ['8', '80% and up'], ['9', '90% and up']] },
      { key: 'audienceRating>>', title: 'Audience rating', values: [['6', '6 and up'], ['7', '7 and up'], ['8', '8 and up'], ['9', '9 and up']] },
    ];
    if (movies) out.push({ key: 'duration', title: 'Runtime', values: [['<<5400000', 'Under 1½ hours'], ['<<7200000', 'Under 2 hours'], ['>>7200000', 'Over 2 hours'], ['>>9000000', 'Over 2½ hours']] });
    else out.push({ key: 'episode.resolution', title: 'Episode resolution', values: [['4k', '4K'], ['1080', '1080p'], ['720', '720p'], ['sd', 'SD']] });
    return out;
  }

  function pickExtra(x) {
    const cur = filters[x.key];
    const values = x.values.map(v => ({ label: v[1], on: !!cur && cur.value === v[0], run: () => {
      filters[x.key] = { value: v[0], label: x.title + ': ' + v[1] };
      applyFilters();
      openFilters();
    } }));
    if (cur) values.unshift({ icon: icons.close, label: 'Any ' + x.title.toLowerCase(), run: () => { delete filters[x.key]; applyFilters(); openFilters(); } }, null);
    showMenu({ title: x.title, items: values, anchor: tools[toolIndex] && tools[toolIndex].el });
  }

  function applyFilters() {
    if (remember) store.set('filters:' + sk, filters);
    reload();
  }

  // A value list for one filter (genres, studios…); picking one goes back to Filters.
  async function pickValue(kind) {
    try {
      const mc = await srv.get('/library/sections/' + section.key + '/' + kind.filter, { type: type() }, { maxAge: 600000 });
      const cur = filters[kind.filter];
      const values = (mc.Directory || []).map(d => ({
        label: d.title, on: !!cur && String(cur.value) === String(d.key),
        run: () => {
          filters[kind.filter] = { value: d.key, label: kind.title === 'Genre' ? d.title : kind.title + ': ' + d.title };
          applyFilters();
          openFilters();
        },
      }));
      if (cur) values.unshift({ icon: icons.close, label: 'Any ' + kind.title.toLowerCase(), run: () => { delete filters[kind.filter]; applyFilters(); openFilters(); } }, null);
      showMenu({ title: kind.title, items: values.length ? values : [{ label: 'Nothing to filter by', run: () => {} }], anchor: tools[toolIndex] && tools[toolIndex].el });
    } catch (e) {
      error('filter values failed', e);
    }
  }

  // Sort: the server's sorts for this library, a few standard extras Plex
  // supports, and Random last; the one in use again turns it around.
  async function loadSorts() {
    if (serverSorts) return serverSorts;
    const server = srv;
    let list = [];
    try {
      const mc = await server.get('/library/sections/' + section.key + '/sorts', { type: type() }, { maxAge: 600000 });
      list = (mc.Directory || []).filter(d => d.key && d.title && d.key !== 'lastViewedAt')
        .map(d => ({ key: d.key, descKey: d.descKey || d.key + ':desc', title: d.title, desc: d.defaultDirection === 'desc' }));
    } catch (e) { error('sorts failed', e); }
    if (!list.length) list = SORTS.map(o => ({ key: o.id.replace(':desc', ''), descKey: o.id.replace(':desc', '') + ':desc', title: o.label, desc: /:desc$/.test(o.id) }));
    const extra = [['viewCount', 'Plays'], ['updatedAt', 'Last updated'], ['userRating', 'Your rating']]
      .concat(music ? [] : [['year', 'Year']])
      .concat(movies ? [['mediaSize', 'File size'], ['mediaBitrate', 'Bitrate']] : [])
      .filter(e => !list.some(c => c.key === e[0]));
    list = list.concat(extra.map(e => ({ key: e[0], descKey: e[0] + ':desc', title: e[1], desc: true })));
    if (!music) {
      const awardSort = { key: 'awards', descKey: 'awards:desc', title: 'Awards', desc: true };
      if (movies) {
        const durAt = list.findIndex(c => c.key === 'duration');
        if (durAt >= 0) list.splice(durAt, 0, awardSort);
        else list.push(awardSort);
      } else {
        const audAt = list.findIndex(c => c.key === 'audienceRating');
        if (audAt >= 0) list.splice(audAt + 1, 0, awardSort);
        else list.push(awardSort);
      }
    }
    const r = list.findIndex(c => c.key === 'random');
    const random = r >= 0 ? list.splice(r, 1)[0] : { key: 'random', descKey: 'random', title: 'Random', desc: false };
    serverSorts = list.concat([random]);
    return serverSorts;
  }

  async function openSorts() {
    await loadSorts();
    const items = serverSorts.map(c => ({
      label: '',
      icon: sortIcon(c.key, movies),
      on: c.key === sort || c.descKey === sort,
      stay: true,
      c,
      run() {
        const inUse = c.key === sort || c.descKey === sort;
        const isDesc = sort === c.descKey && c.key !== c.descKey;
        const desc = inUse ? !isDesc : c.desc;
        sort = desc ? c.descKey : c.key;
        sortLabel = c.key === 'random' ? 'Random' : c.title + (desc ? ' ↓' : ' ↑');
        if (whole && !startFilter) store.set('sort:' + sk, { key: sort, label: sortLabel });
        sync();
        renderTools();
        reload();
      },
    }));
    const sync = () => {
      items.forEach(it => {
        const c = it.c;
        const inUse = c.key === sort || c.descKey === sort;
        const isDesc = sort === c.descKey && c.key !== c.descKey;
        const arrow = c.key === 'random' || !inUse ? '' : isDesc ? '  ↓' : '  ↑';
        it.on = inUse;
        relabel(it, c.title + arrow);
        if (it.rowEl) it.rowEl.classList.toggle('on', inUse);
      });
    };
    sync();
    showMenu({ title: 'Sort ' + sectionLabel(section), subtitle: 'Select again to reverse · Back to close', items, anchor: tools[toolIndex] && tools[toolIndex].el });
  }

  function doShuffle() {
    if (collection) shuffle({ collection, total: grid.total });
    else shuffle({ sections: [section], unwatched });
  }

  reload();
  if (whole) loadSorts();
  // A Collections tab Home already knows is empty: the message and the
  // toolbar from the first frame, not after the server answers.
  const me = (session.user && session.user.uuid) || '';
  if (collections && !(store.get('collectionSections:' + me, []) || []).some(x => String(x.key) === String(section.key))) { guessedEmpty = true; showEmpty(true); }

  function jump(dir) {
    if (letters.length) {
      const i = grid.index;
      let li = letters.findIndex((l, k) => i >= l.start && (k === letters.length - 1 || i < letters[k + 1].start));
      li = Math.max(0, Math.min(letters.length - 1, li + dir));
      grid.focusIndex(letters[li].start);
      setFocusLine(focusInfo, letters[li].title);
    } else {
      grid.focusIndex(grid.index + dir * grid.cols * 3);
    }
  }

  return {
    el,
    name: 'library',
    destroy() { if (topBar) topBar.destroy(); clearTimeout(ambTimer); clearInterval(refreshTimer); document.removeEventListener('visibilitychange', onWake); unwatch(); unwatchTitles(); },
    onHide() { visible = false; },
    onShow() {
      visible = true;
      ambience.restore();
      if (topBar) topBar.show();
      if (grid) grid.refresh();
      if (builtWith !== prefsVersion()) {
        // Settings → Library changed the grid; a new default view applies unless
        // this library has its own.
        const listBefore = listView();
        view = (whole && store.get('view:' + sk)) || pref('libraryView');
        rebuildGrid(listBefore !== listView());
      }
      if (titleEl && !whole) fitText(titleEl, 58, 36);
      fitHead();
      // Back from a title page or the player: watched state and new media.
      if (Date.now() - refreshedAt > 5000) softRefresh();
    },
    onKey(action) {
      if (zone === 'bar') {
        if (topBar.onKey(action)) return true;
        if (topBar.isSide && (action === 'right' || action === 'back')) { zone = grid.total ? 'grid' : 'tabs'; renderZone(); return true; }
        if (topBar.isSide && action === 'up') { zone = libTabs ? 'tabs' : tools.length ? 'tools' : 'grid'; renderZone(); return true; }
        if (topBar.isSide && action === 'down') { zone = grid.total ? 'grid' : libTabs ? 'tabs' : 'tools'; renderZone(); return true; }
        if (!topBar.isSide && action === 'down') { zone = 'tabs'; renderZone(); return true; }
        return action !== 'back';
      }
      if (zone === 'tabs') {
        if (action === 'back') return false;
        if (action === 'up' && topBar && !topBar.isSide) { zone = 'bar'; renderZone(); return true; }
        if (action === 'down' && tools.length) { zone = 'tools'; toolIndex = Math.min(toolIndex, tools.length - 1); renderZone(); return true; }
        if (action === 'down' && !grid.total) {
          if (tools.length) { zone = 'tools'; toolIndex = Math.max(0, tools.findIndex(t => t.make)); renderZone(); }
          return true;
        }
        if (action === 'down') { zone = 'grid'; renderZone(); return true; }
        return libTabs.onKey(action);
      }
      if (zone === 'tools') {
        switch (action) {
          case 'left':
            if (toolIndex === 0 && topBar && topBar.isSide) { zone = 'bar'; renderZone(); return true; }
            if (toolIndex === 0 && libTabs) { zone = 'tabs'; tabsFromTools = true; renderZone(); return true; }
            if (toolIndex === 0) return false;
            toolIndex = Math.max(0, toolIndex - 1); renderZone(); return true;
          case 'right': toolIndex = Math.min(tools.length - 1, toolIndex + 1); renderZone(); return true;
          case 'down':
            if (!grid.total) return true;
            zone = 'grid'; renderZone(); return true;
          case 'back': return false;
          case 'enter': if (tools[toolIndex]) tools[toolIndex].run(); return true;
          case 'up':
            if (libTabs) { zone = 'tabs'; renderZone(); return true; }
            if (topBar && !topBar.isSide) { zone = 'bar'; renderZone(); return true; }
            return false;
        }
        return true;
      }
      if (zone === 'letters') {
        switch (action) {
          case 'up': case 'down':
            letterIndex = Math.max(0, Math.min(letters.length - 1, letterIndex + (action === 'up' ? -1 : 1)));
            grid.focusIndex(letters[letterIndex].start); // its page loads as the grid gets there
            lightRail();
            return true;
          case 'left': case 'enter': case 'back': zone = 'grid'; renderZone(); return true;
        }
        return true;
      }
      switch (action) {
        case 'left':
          if (!grid.move(-1, 0)) {
            if (topBar && topBar.isSide) { zone = 'bar'; renderZone(); return true; }
            return false;
          }
          return true;
        case 'right': if (!grid.move(1, 0)) toRail(); return true;
        case 'up':
          // Onto the row of tabs and tools (in Left mode, tools sit directly above the grid).
          if (grid.index < grid.cols && (tools.length || libTabs)) {
            zone = tools.length ? 'tools' : (libTabs ? 'tabs' : 'tools');
            renderZone(); return true;
          }
          if (grid.index < grid.cols) return false;
          grid.move(0, -1); return true;
        case 'down': grid.move(0, 1); return true;
        case 'pageup': jump(-1); return true;
        case 'pagedown': jump(1); return true;
        case 'enter': grid.select(); return true;
        case 'play': case 'playpause': if (grid.current() && grid.current().type !== 'collection') playItem(grid.current()); return true;
        case 'yellow': if (whole) openSorts(); return true;
        case 'menu': {
          // Refetch just the focused page afterwards: watched badges change.
          const page = Math.floor(grid.index / PAGE);
          // In a collection, a removal changes the count: reload it all.
          if (grid.current() && grid.current().type === 'collectionGroup') return true; // J-FLIX's, not the server's: no menu
          const anchor = grid.currentEl();
          itemMenu(grid.current(), { collection, anchor, beside: !!anchor, onChange: collection || collectionList ? reload : () => { pages.delete(page); loadPage(page); } });
          return true;
        }
        case 'back':
          if (grid.index > grid.cols * 2) { grid.focusIndex(0); return true; }
          return false;
      }
      return false;
    },
  };
}

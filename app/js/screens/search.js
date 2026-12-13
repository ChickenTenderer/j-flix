// Search across the server. Focusing the input brings up Samsung's on-screen
// keyboard; results update as you type.
import { enabled as seerrEnabled, search as seerrSearch } from '../plex/seerr.js';
import { search as discoverSearch, discoverId } from '../plex/discover.js';
import { h, setText, setTransform, toggleClass } from '../util/dom.js';
import { Row } from '../ui/row.js';
import { session } from '../session.js';
import { searchAll } from '../plex/shared.js';
import { openItem, playItem, itemMenu, openPerson } from '../nav.js';
import { error, warn } from '../util/log.js';
import * as icons from '../ui/icons.js';
import { useAmbience } from '../ui/backdrop.js';
import * as store from '../util/store.js';

const IME_DONE = 65376;
const IME_CANCEL = 65385;
const RECENT_MAX = 12;

// What was opened from search results, newest first, per Plex Home user:
// shown when the box is empty, so the remote's keyboard isn't needed twice.
const recentKey = () => 'recentSearch:' + ((session.user && session.user.uuid) || '');
const KEEP = ['ratingKey', 'key', 'type', 'title', 'thumb', 'art', 'year', 'grandparentTitle', 'grandparentThumb',
  'grandparentRatingKey', 'parentRatingKey', 'parentTitle', 'parentIndex', 'index', 'sub', 'tagKey', 'filter', 'viewCount', 'leafCount', 'viewedLeafCount', 'seerr', 'remote', 'summary'];
// What was typed, newest first (Recent searches): OK runs it again.
const queryKey = () => 'recentQueries:' + ((session.user && session.user.uuid) || '');
const QUERIES_MAX = 10;
function rememberQuery(q) {
  if (!q || q.length < 2) return;
  const list = store.get(queryKey(), []).filter(x => x.toLowerCase() !== q.toLowerCase());
  list.unshift(q);
  store.set(queryKey(), list.slice(0, QUERIES_MAX));
}

function forgetAll() {
  store.set(queryKey(), undefined);
  store.set(recentKey(), undefined);
}

// A row of words (Recent searches) with Clear history at its end, moved
// along like a Row of tiles.
class WordRow {
  constructor({ title, words, onSelect, onClear }) {
    this.items = words.map(w => ({ word: w })).concat([{ clear: true }]);
    this.index = 0;
    this.onSelect = onSelect;
    this.onClear = onClear;
    this.el = h('section', 'row word-row');
    setText(h('h2', 'row-title', this.el), title);
    const clip = h('div', 'word-clip', this.el);
    this.track = h('div', 'word-track', clip);
    this.chips = this.items.map(it => {
      const c = h('div', 'word-chip' + (it.clear ? ' word-clear' : ''), this.track);
      if (it.clear) c.innerHTML = icons.close;
      h('span', '', c).textContent = it.clear ? 'Clear history' : it.word;
      return c;
    });
    this.height = 64 + 76 + 24;
    this.render();
  }
  current() { return null; } // not a title: Play and the item menu leave it alone
  setActive(on) { this.active = on; toggleClass(this.el, 'active', on); this.render(); }
  move(dx) {
    const next = this.index + dx;
    if (next < 0 || next >= this.items.length) return false;
    this.index = next;
    this.render();
    return true;
  }
  select() {
    const it = this.items[this.index];
    if (it.clear) this.onClear(); else this.onSelect(it.word);
  }
  render() {
    this.chips.forEach((c, i) => toggleClass(c, 'focus', !!this.active && i === this.index));
    const c = this.chips[this.index];
    // Keep the focused word on screen (from the left edge until it's past the middle).
    const x = c ? Math.max(0, c.offsetLeft + c.offsetWidth / 2 - 860) : 0;
    setTransform(this.track, 'translateX(' + (-x) + 'px)');
  }
}

function remember(item) {
  const slim = {};
  KEEP.forEach(k => { if (item[k] != null) slim[k] = item[k]; });
  const list = store.get(recentKey(), []).filter(x => x.ratingKey !== item.ratingKey);
  list.unshift(slim);
  store.set(recentKey(), list.slice(0, RECENT_MAX));
}

export function SearchScreen() {
  const el = h('div', 'screen search');
  const ambience = useAmbience();
  const bar = h('div', 'search-bar', el);
  const icon = h('div', 'search-icon', bar);
  icon.innerHTML = icons.search;
  const input = h('input', 'search-input', bar);
  input.type = 'text';
  input.placeholder = 'Search movies, shows, music and people';
  input.setAttribute('autocomplete', 'off');
  const status = h('div', 'search-status', el);
  const clip = h('div', 'search-rows', el);
  const track = h('div', 'rows-track', clip);

  let rows = [];
  let rowIndex = -1; // -1 = input
  let timer = 0;
  let query = '';
  let generation = 0;

  async function run(q) {
    query = q;
    const gen = ++generation;
    if (q.length < 2) { setRows(recentHubs()); setText(status, ''); return; }
    setText(status, 'Searching…');
    try {
      // Plex Discover (movies, shows, people not on your servers) and Seerr
      // (Settings → Library → Requests), merged in once they answer.
      const outside = seerrEnabled() ? seerrSearch(q).catch(() => []) : Promise.resolve([]);
      const disc = discoverSearch(q).catch(e => { warn('discover search failed', e.message || e); return { titles: [], people: [] }; });
      const hubs = await searchAll(q); // your server and the shared ones
      if (gen !== generation) return;
      setRows(hubs);
      setText(status, hubs.length ? '' : 'Searching beyond your servers…');
      const [more, d] = await Promise.all([outside, disc]);
      if (gen !== generation) return;
      // Deduplicate Discover titles against what is already on your servers or in Seerr.
      const haveGuid = new Set();
      const haveTitle = new Set();
      hubs.forEach(hb => (hb.Metadata || []).forEach(it => {
        const id = discoverId(it);
        if (id) haveGuid.add(id);
        if (it.title) haveTitle.add(it.title.toLowerCase() + ':' + (it.year || ''));
      }));
      more.forEach(it => { if (it.title) haveTitle.add(it.title.toLowerCase() + ':' + (it.year || '')); });
      const extraTitles = more.concat((d.titles || []).filter(it => {
        const id = discoverId(it);
        if (id && haveGuid.has(id)) return false;
        return !haveTitle.has((it.title || '').toLowerCase() + ':' + (it.year || ''));
      }));
      const extraPeople = (d.people || []);
      const combined = hubs.slice();
      if (extraTitles.length) combined.push({ title: 'Not in your library', type: 'mixed', Metadata: extraTitles, outside: true });
      if (extraPeople.length) combined.push({ title: 'People', type: 'actor', Metadata: extraPeople, discoverPeople: true });
      if (extraTitles.length || extraPeople.length) {
        const at = rowIndex;
        setRows(combined);
        rowIndex = Math.min(at, rows.length - 1);
        render();
      }
      setText(status, combined.length ? '' : 'Nothing found for “' + q + '”');
    } catch (e) {
      error('search failed', e);
      setText(status, 'Search failed');
    }
  }

  const MUSIC_TYPES = { artist: 1, album: 1, track: 1 };

  function matchScore(hub, q) {
    if (!q) return 0;
    let best = 0;
    for (const it of (hub.Metadata || hub.Directory || [])) {
      const t = (it.title || '').trim().toLowerCase();
      if (!t) continue;
      if (t === q) return 3;
      if (t.startsWith(q)) best = Math.max(best, 2);
      else if (t.indexOf(q) >= 0) best = Math.max(best, 1);
    }
    return best;
  }

  // Actors and directors in one People row after the titles, each person once
  // (in the shape the cast row uses, so the actor page opens as from a title).
  // Movies and TV come before music unless music is a much closer match.
  function withPeople(hubs) {
    const titles = hubs.filter(hb => hb.type !== 'actor' && hb.type !== 'director' && !hb.outside);
    const music = titles.filter(hb => MUSIC_TYPES[hb.type]);
    const video = titles.filter(hb => !MUSIC_TYPES[hb.type]);
    const q = query.trim().toLowerCase();
    const bestVideo = video.reduce((m, hb) => Math.max(m, matchScore(hb, q)), 0);
    const bestMusic = music.reduce((m, hb) => Math.max(m, matchScore(hb, q)), 0);
    const ordered = bestMusic >= bestVideo + 2 ? music.concat(video) : video.concat(music);
    const outside = hubs.filter(hb => hb.outside); // Seerr's, after the titles and before People
    const seen = new Set();
    const people = [];
    hubs.filter(hb => hb.type === 'actor' || hb.type === 'director').forEach(hb => {
      (hb.Metadata || hb.Directory || []).forEach(p => {
        const name = p.tag || p.title;
        if (!name || seen.has(name.toLowerCase())) return;
        seen.add(name.toLowerCase());
        if (hb.discoverPeople) { people.push(p); return; }
        const role = hb.type === 'director' ? 'Director' : 'Actor';
        people.push({ type: 'person', title: name, sub: role, thumb: p.thumb, tagKey: p.tagKey, filter: p.filter,
          ratingKey: 'person:' + p.id + ':' + role.toLowerCase() });
      });
    });
    return ordered.concat(outside, people.length ? [{ title: 'People', type: 'person', Metadata: people }] : []);
  }

  function recentHubs() {
    const list = store.get(recentKey(), []);
    const titles = list.filter(x => x.type !== 'person' && !MUSIC_TYPES[x.type]);
    const music = list.filter(x => MUSIC_TYPES[x.type]);
    const people = list.filter(x => x.type === 'person');
    const words = store.get(queryKey(), []);
    return [].concat(words.length || list.length ? [{ title: 'Recent searches', type: 'words', words, recent: true }] : [],
      titles.length ? [{ title: 'Recently searched', type: 'recent', Metadata: titles }] : [],
      music.length ? [{ title: 'Recently searched music', type: 'recent', square: true, Metadata: music }] : [],
      people.length ? [{ title: 'Recently searched people', type: 'person', Metadata: people, recent: true }] : []);
  }

  function setRows(hubs) {
    track.innerHTML = '';
    let y = 16;
    rows = (hubs.some(hb => hb.recent || hb.type === 'recent') ? hubs : withPeople(hubs)).map(hub => {
      if (hub.type === 'words') {
        const row = new WordRow({
          title: hub.title, words: hub.words,
          onSelect: w => { input.value = w; clearTimeout(timer); run(w); },
          onClear: () => { forgetAll(); rowIndex = -1; setRows(recentHubs()); focusInput(); },
        });
        setTransform(row.el, 'translateY(' + y + 'px)');
        row.y = y;
        y += row.height;
        track.appendChild(row.el);
        return row;
      }
      if (hub.type === 'person') {
        const row = new Row({ title: hub.title, kind: 'person', caption: true, items: hub.Metadata, onSelect: p => { remember(p); rememberQuery(query); openPerson(p); } });
        setTransform(row.el, 'translateY(' + y + 'px)');
        row.y = y;
        y += row.height;
        track.appendChild(row.el);
        return row;
      }
      const row = new Row({
        title: hub.title, kind: hub.type === 'episode' ? 'episode' : 'poster',
        size: MUSIC_TYPES[hub.type] || hub.square ? { w: 240, h: 240 } : undefined,
        caption: true, items: hub.Metadata, onSelect: item => { remember(item); rememberQuery(query); openItem(item); },
      });
      setTransform(row.el, 'translateY(' + y + 'px)');
      row.y = y;
      y += row.height;
      track.appendChild(row.el);
      return row;
    });
    if (rowIndex >= rows.length) rowIndex = rows.length - 1;
    render();
  }

  function render() {
    rows.forEach((r, i) => r.setActive(i === rowIndex));
    el.classList.toggle('in-input', rowIndex < 0);
    const y = rowIndex > 0 ? rows[rowIndex].y - 16 : 0;
    setTransform(track, 'translateY(' + (-y) + 'px)');
  }

  function focusInput() {
    rowIndex = -1;
    render();
    input.focus();
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => run(input.value.trim()), 350);
  });
  input.addEventListener('keydown', e => {
    if (e.keyCode === IME_DONE || e.keyCode === 13) {
      input.blur();
      run(input.value.trim());
      rememberQuery(input.value.trim());
      if (rows.length) { rowIndex = 0; render(); }
    } else if (e.keyCode === IME_CANCEL) {
      input.blur();
    }
  });

  return {
    el,
    name: 'search',
    onShow() {
      ambience.restore();
      if (!query) setRows(recentHubs());
      if (rowIndex < 0) setTimeout(focusInput, 50);
    },
    onHide() { input.blur(); },
    onKey(action) {
      if (rowIndex < 0) {
        if (action === 'down' && rows.length) { input.blur(); rowIndex = 0; render(); return true; }
        if (action === 'enter') { input.focus(); return true; }
        if (action === 'back') { input.blur(); return false; }
        return true;
      }
      const row = rows[rowIndex];
      switch (action) {
        case 'left': row.move(-1); return true;
        case 'right': row.move(1); return true;
        case 'up': if (rowIndex === 0) focusInput(); else { rowIndex--; render(); } return true;
        case 'down': if (rowIndex < rows.length - 1) { rowIndex++; render(); } return true;
        case 'enter': row.select(); return true;
        case 'play': case 'playpause': if (row.current() && row.current().type !== 'person') playItem(row.current()); return true;
        case 'menu': if (row.current()) itemMenu(row.current()); return true;
        case 'back': focusInput(); return true;
      }
      return false;
    },
    destroy() { clearTimeout(timer); generation++; },
  };
}

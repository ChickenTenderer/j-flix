// Plex's Discover service (plex.tv account token): people's bios and credits
// beyond what's in the library.
import { request } from './client.js';
import { session, onUserChange } from '../session.js';
import { pref } from '../util/prefs.js';
import * as store from '../util/store.js';
import { isFast } from '../input.js';
import { arrangeExploreHubs } from '../util/shelves.js';

const DISCOVER = 'https://discover.provider.plex.tv';
let warmed = false;

// The TV takes seconds to open its first TLS connection; open it while the
// user is still looking at the cast row, not after they pick someone.
export function warm() {
  if (warmed) return;
  warmed = true;
  fetch(DISCOVER + '/identity').catch(() => {});
}

const personId = id => String(id || '').replace(/^\/library\/people\//, '');

export async function person(id) {
  const json = await request(DISCOVER + '/library/people/' + personId(id), { token: session.token });
  return ((json.MediaContainer || {}).Metadata || [])[0] || null;
}

// [{ type: 'actor' | 'director' | 'appeared' | ..., title, Credit: [{ role, Metadata }] }]
export async function credits(id) {
  const json = await request(DISCOVER + '/library/people/' + personId(id) + '/credits', { token: session.token });
  return (json.MediaContainer || {}).CreditGroup || [];
}

// --- Watchlist (plex.tv, per account) -----------------------------------
// Discover ids are the 24-hex tail of a plex:// guid.

let wlSet = null;
let wlUser = '';
const wlKnown = new Map();   // id → boolean (confirmed this session)
const wlPending = new Map(); // id → Promise<boolean> (in-flight lookup)
let activeItem = null;

function wlKey() {
  return 'watchlist:' + ((session.user && session.user.uuid) || '');
}

function ensureWlCache() {
  const u = (session.user && session.user.uuid) || '';
  if (wlSet && wlUser === u) return wlSet;
  wlUser = u;
  wlKnown.clear();
  wlPending.clear();
  const saved = store.get(wlKey());
  wlSet = Array.isArray(saved) ? new Set(saved) : null;
  return wlSet;
}

function saveWlCache() {
  if (!wlSet) return;
  store.set(wlKey(), Array.from(wlSet));
}

export function setActiveItem(item) {
  activeItem = item || null;
}

export function prefetchActiveWatchlist() {
  if (!activeItem) return;
  const id = discoverId(activeItem);
  if (id && !wlKnown.has(id) && !wlPending.has(id)) onWatchlist(id).catch(() => {});
}

export function isWatchlistedCached(id) {
  if (!id) return null;
  ensureWlCache();
  if (wlKnown.has(id)) return wlKnown.get(id);
  return wlSet ? wlSet.has(id) : null;
}

function itemDiscoverId(w) {
  return discoverId(w) || (w && /^[0-9a-f]{24}$/.test(w.ratingKey || '') ? w.ratingKey : null);
}

export async function warmWatchlist() {
  if (!session.token) return;
  const u = (session.user && session.user.uuid) || '';
  try {
    const ids = [];
    let start = 0;
    const page = 100;
    while (start < 2000) {
      const r = await watchlist(start, page);
      const list = r.items || [];
      list.forEach(w => { const id = itemDiscoverId(w); if (id) ids.push(id); });
      if (list.length < page || (r.total != null && start + list.length >= r.total)) break;
      start += list.length;
    }
    if (((session.user && session.user.uuid) || '') !== u) return;
    wlUser = u;
    wlSet = new Set(ids);
    saveWlCache();
  } catch (e) { /* offline or rate-limited: keep previous cache */ }
}

onUserChange(() => { wlSet = null; wlKnown.clear(); wlPending.clear(); if (session.token) warmWatchlist(); });

export function discoverId(item) {
  const guid = item.type === 'episode' || item.type === 'season' ? (item.grandparentGuid || item.parentGuid) : item.guid;
  const m = /^plex:\/\/(movie|show|episode|season)\/([0-9a-f]{24})$/.exec(guid || '');
  return m ? m[2] : null;
}

// Global search on Plex Discover: movies, shows, and people not necessarily on
// any of your Plex servers.
export async function search(query, limit = 15) {
  if (!session.token || !query) return { titles: [], people: [] };
  const json = await request(DISCOVER + '/library/search', {
    token: session.token,
    params: { query, limit, searchTypes: 'movies,tv,people', searchProviders: 'discover', includeMetadata: 1 },
  });
  const titles = [];
  const people = [];
  const seenT = new Set();
  const seenP = new Set();
  const groups = (json && json.MediaContainer && json.MediaContainer.SearchResults) || [];
  for (const g of groups) {
    for (const r of (g.SearchResult || [])) {
      const m = r.Metadata;
      if (m && (m.type === 'movie' || m.type === 'show') && m.ratingKey && !seenT.has(m.ratingKey)) {
        seenT.add(m.ratingKey);
        titles.push({
          type: m.type, title: m.title, year: m.year, thumb: m.thumb, art: m.art, summary: m.summary,
          guid: m.guid || 'plex://' + m.type + '/' + m.ratingKey,
          ratingKey: 'discover:' + m.ratingKey,
          sub: m.year ? String(m.year) : '',
          remote: true,
        });
      }
      const p = r.Directory || (m && m.type === 'person' ? m : null);
      if (p && (p.type === 'person' || (p.key && p.key.indexOf('/library/people/') === 0))) {
        const name = p.tag || p.title;
        if (!name || seenP.has(name.toLowerCase())) continue;
        seenP.add(name.toLowerCase());
        const id = p.id || p.ratingKey || (p.key || '').split('/').pop();
        people.push({
          type: 'person', title: name, sub: p.role || 'Person', thumb: p.thumb,
          tagKey: p.key || ('/library/people/' + id),
          ratingKey: 'person:discover:' + id,
        });
      }
    }
  }
  return { titles, people };
}

export async function watchlist(start, size) {
  const json = await request(DISCOVER + '/library/sections/watchlist/all', {
    token: session.token,
    params: { sort: 'watchlistedAt:desc', includeCollections: 1, includeExternalMedia: 1, 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': size },
  });
  const mc = json.MediaContainer || {};
  const items = mc.Metadata || [];
  if (start === 0 && items.length) {
    const s = ensureWlCache() || (wlSet = new Set());
    items.forEach(w => { const id = itemDiscoverId(w); if (id) s.add(id); });
    saveWlCache();
  }
  return { total: mc.totalSize != null ? mc.totalSize : mc.size, items };
}

export function onWatchlist(id) {
  ensureWlCache();
  if (wlPending.has(id)) return wlPending.get(id);
  const p = request(DISCOVER + '/library/metadata/' + id + '/userState', { token: session.token }).then(json => {
    const st = (json.MediaContainer || {}).UserState;
    const state = Array.isArray(st) ? st[0] : st;
    const yes = !!(state && state.watchlistedAt);
    wlKnown.set(id, yes);
    const s = ensureWlCache() || (wlSet = new Set());
    if (s.has(id) !== yes) {
      if (yes) s.add(id); else s.delete(id);
      saveWlCache();
    }
    return yes;
  }).finally(() => wlPending.delete(id));
  wlPending.set(id, p);
  return p;
}

export function setWatchlisted(id, on) {
  ensureWlCache();
  wlKnown.set(id, !!on);
  const s = wlSet || (wlSet = new Set());
  if (on) s.add(id); else s.delete(id);
  saveWlCache();
  return request(DISCOVER + '/actions/' + (on ? 'addToWatchlist' : 'removeFromWatchlist'), {
    method: 'PUT', token: session.token, params: { ratingKey: id },
  });
}

// --- Ratings of what isn't in the library (plex.tv keeps them per account,
// as Plex's own apps rate a film from an actor's filmography). 1–10, -1 clears.

export function rateDiscover(id, rating) {
  return request(DISCOVER + '/actions/rate', {
    method: 'PUT', token: session.token, params: { identifier: 'tv.plex.provider.discover', key: id, rating },
  });
}

// Watched in plex.tv (a title not on your server), as Plex's own apps mark it:
// it goes in your watch history dated now (community.js setActivityDate moves it).
export function markWatched(id) {
  return request(DISCOVER + '/actions/scrobble', {
    method: 'PUT', token: session.token, params: { identifier: 'tv.plex.provider.discover', key: id },
  });
}
export function markUnwatched(id) {
  return request(DISCOVER + '/actions/unscrobble', {
    method: 'PUT', token: session.token, params: { identifier: 'tv.plex.provider.discover', key: id },
  });
}

// Your plex.tv state of one title: { watched, rating (1–10, 0 none) }.
export async function watchState(id) {
  const json = await request(DISCOVER + '/library/metadata/' + id + '/userState', { token: session.token });
  const st = (json.MediaContainer || {}).UserState;
  const u = (Array.isArray(st) ? st[0] : st) || {};
  return { watched: (u.viewCount || 0) > 0, rating: u.userRating > 0 ? u.userRating : 0 };
}

// Your ratings of these discover ids, fifty a request: id → 1–10 (unrated left out).
export async function discoverRatings(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const json = await request(DISCOVER + '/library/metadata/' + ids.slice(i, i + 50).join(',') + '/userState', { token: session.token }).catch(() => ({}));
    const st = (json.MediaContainer || {}).UserState;
    (Array.isArray(st) ? st : st ? [st] : []).forEach(u => { if (u.userRating > 0) out[u.ratingKey] = u.userRating; });
  }
  return out;
}

// --- Explore: Plex's own rows (Trending on Your Services, Best Movies of the
// Year, Trending Trailers, Browse by Award…), as Plex promotes them: the
// promoted hubs, the home page's, then the movie and show pages' own. Each row's first items
// come back as Discover gives them (titles, trailers, or lists to browse);
// Explore turns them into tiles. Genres and decades are left out.

const EXPLORE_PAGES = ['/hubs/promoted', '/hubs/sections/home', '/hubs/sections/movies', '/hubs/sections/shows'];
const SKIP_HUB = /genres|decades|preferred-services/i;
const SKIP_HUB_TITLE = /available on your (streaming )?services/i;

// A Discover container's entries: its titles (Metadata) and its folders
// (Directory: genres, awards, collections), the folders marked so. Some
// browse pages (like awards) return nested Hubs instead of a flat list.
function entriesOf(mc) {
  const out = (mc.Metadata || []).concat((mc.Directory || []).map(d => Object.assign({ isDirectory: true }, d)));
  if (!out.length && Array.isArray(mc.Hub)) {
    const seen = new Set();
    for (const hb of mc.Hub) {
      for (const e of entriesOf(hb)) {
        const k = e.ratingKey || e.key || e.guid;
        if (k && seen.has(k)) continue;
        if (k) seen.add(k);
        out.push(e);
      }
    }
  }
  return out;
}

// progress(hubs): called first with all hub titles and items: null (so the
// page can lay out its wireframe), then top-down as each row fills the
// visible width (FIRST items), then a second top-down pass for the rest.
// Just the Explore hub list (key + title), for Settings → Home → Rows in Explore.
export async function exploreHubList() {
  const pages = await Promise.all(EXPLORE_PAGES.map(path => request(DISCOVER + path, { token: session.token, params: { includeMeta: 1 } })
    .then(json => (json.MediaContainer || {}).Hub || [], () => [])));
  const seen = new Set();
  return [].concat(...pages).filter(hb => {
    if (!hb.key || SKIP_HUB.test(hb.key) || SKIP_HUB_TITLE.test(hb.title || '') || seen.has(hb.key)) return false;
    seen.add(hb.key);
    return true;
  }).map(hb => ({ key: hb.key, title: hb.title }));
}

const EXPLORE_FIRST = 8;
export async function exploreHubs(count = 20, progress = null, alive = null) {
  const hubs = arrangeExploreHubs(await exploreHubList());
  const out = hubs.map(hb => ({ key: hb.key, title: hb.title, items: null }));
  if (progress) progress(out.slice());
  const first = Math.min(count, EXPLORE_FIRST);
  // Pass 1: fill the visible posters top-down, one row at a time.
  for (let i = 0; i < hubs.length; i++) {
    if (alive && !alive()) return out;
    const hb = hubs[i];
    const items = await request(DISCOVER + hb.key, { token: session.token, params: { count: first, includeMeta: 1 } })
      .then(j => entriesOf(j.MediaContainer || {}), () => []);
    out[i] = { key: hb.key, title: hb.title, items };
    if (progress) progress(out.slice());
  }
  // Pass 2: fill in the rest of each row off to the right.
  if (count > first) {
    for (let i = 0; i < hubs.length; i++) {
      if (alive && !alive()) return out;
      if (!out[i].items || out[i].items.length < first) continue;
      const hb = hubs[i];
      const items = await request(DISCOVER + hb.key, { token: session.token, params: { count, includeMeta: 1 } })
        .then(j => entriesOf(j.MediaContainer || {}), () => out[i].items);
      if (items.length > out[i].items.length) {
        out[i] = { key: hb.key, title: hb.title, items };
        if (progress) progress(out.slice());
      }
    }
  }
  return out;
}

// The entries of one Discover list (an award, a collection), up to 200.
function discoverUrl(key) {
  return /^https?:\/\//i.test(key) ? key : DISCOVER + (key.startsWith('/') ? key : '/' + key);
}

export async function browseDiscoverPage(key) {
  const json = await request(discoverUrl(key), { token: session.token, params: { count: 200, includeMeta: 1 } });
  const mc = json.MediaContainer || {};
  if (Array.isArray(mc.Hub) && mc.Hub.length) {
    const hubs = await Promise.all(mc.Hub.map(hb => {
      const inline = entriesOf(hb);
      if (inline.length) return Promise.resolve({ title: hb.title || '', items: inline });
      if (!hb.key) return Promise.resolve({ title: hb.title || '', items: [] });
      return request(discoverUrl(hb.key), { token: session.token, params: { count: 30, includeMeta: 1 } })
        .then(j => ({ title: hb.title || '', items: entriesOf(j.MediaContainer || {}) }),
          () => ({ title: hb.title || '', items: [] }));
    }));
    return { hubs: hubs.filter(h => h.items.length), items: null };
  }
  return { hubs: null, items: entriesOf(mc) };
}

export async function browseDiscover(key) {
  const json = await request(discoverUrl(key), { token: session.token, params: { count: 200, includeMeta: 1 } });
  const mc = json.MediaContainer || {};
  const direct = entriesOf(mc);
  if (direct.length || !Array.isArray(mc.Hub) || !mc.Hub.length) return direct;
  const pages = await Promise.all(mc.Hub.filter(hb => hb.key).map(hb =>
    request(discoverUrl(hb.key), { token: session.token, params: { count: 50, includeMeta: 1 } })
      .then(j => entriesOf(j.MediaContainer || {}), () => [])));
  const seen = new Set();
  const out = [];
  for (const list of pages) {
    for (const e of list) {
      const k = e.ratingKey || e.key || e.guid;
      if (k && seen.has(k)) continue;
      if (k) seen.add(k);
      out.push(e);
    }
  }
  return out;
}

// --- A title's Discover record (plex.tv) ----------------------------------
// Fetched once per title per run, for what the library doesn't have:
// awards: { kind: 'oscar' | 'emmy', wins, nominations } or null (films and shows)
// advisory: Common Sense Media's { age, line } or null
// reviews: Rotten Tomatoes critics' [{ critic, source, text, fresh }]
const detailCache = new Map();
// Persistent awards & critic rating caches on disk:
// awardsCache: { [discoverId]: 0 | [wins, nominations] }
// criticCache: { [discoverId]: 0 | rating (0–10) }
let awardsDisk = null;
let criticDisk = null;
let awardsSaveTimer = 0;
function readAwardsDisk() {
  if (!awardsDisk) awardsDisk = store.get('awardsCache') || {};
  return awardsDisk;
}
function readCriticDisk() {
  if (!criticDisk) criticDisk = store.get('criticCache') || {};
  return criticDisk;
}
function scheduleDiskSave() {
  if (!awardsSaveTimer) {
    awardsSaveTimer = setTimeout(() => {
      awardsSaveTimer = 0;
      if (awardsDisk) store.set('awardsCache', awardsDisk);
      if (criticDisk) store.set('criticCache', criticDisk);
    }, 2000);
  }
}
function saveAward(id, awards) {
  if (!id) return;
  readAwardsDisk()[id] = awards ? [awards.wins || 0, awards.nominations || 0] : 0;
  scheduleDiskSave();
}
function saveCritic(id, critic) {
  if (!id) return;
  readCriticDisk()[id] = critic > 0 ? Math.round(critic * 10) / 10 : 0;
  scheduleDiskSave();
}

// Cast first, then directors and writers, as person tiles (tagKey: their
// Discover id, for the person page).
const people = (list, role) => (list || []).map(p => ({
  type: 'person', title: p.tag, sub: role || p.role || '', thumb: p.thumb, tagKey: p.id,
  ratingKey: 'person:' + p.id + ':' + (role || 'actor'),
}));

const pic = (m, type) => ((m.Image || []).find(i => i.type === type) || {}).url || '';

function readDetails(json, type) {
  const m = ((json.MediaContainer || {}).Metadata || [])[0] || {};
  const awardKind = type === 'movie' ? 'oscar' : type === 'show' ? 'emmy' : null;
  const awardList = awardKind ? (m.AwardNominee || []).filter(a => awardKind === 'oscar' ? a.award === 'Oscar' : /emmy/i.test(a.award || '')) : [];
  const csm = (m.CommonSenseMedia || [])[0];
  const age = csm && (csm.AgeRating || []).find(a => a.age);
  const criticObj = (m.Rating || []).find(r => r.type === 'critic' && r.value > 0);
  const critic = criticObj ? Number(criticObj.value) : (m.rating > 0 ? Number(m.rating) : null);
  return {
    summary: m.summary || '', tagline: m.tagline || '', year: m.year || null, released: m.originallyAvailableAt || '',
    contentRating: m.contentRating || '', duration: m.duration || 0,
    genres: (m.Genre || []).map(g => g.tag).filter(Boolean),
    art: m.art || pic(m, 'background'), thumb: m.thumb || pic(m, 'coverPoster'),
    ratings: Array.isArray(m.Rating) ? m.Rating : [],
    rating: m.rating, audienceRating: m.audienceRating, ratingImage: m.ratingImage, audienceRatingImage: m.audienceRatingImage,
    people: people(m.Role).concat(people(m.Director, 'Director'), people(m.Writer, 'Writer')),
    awards: awardList.length ? { kind: awardKind, wins: awardList.filter(a => a.isWinner).length, nominations: awardList.length } : null,
    critic,
    advisory: csm && (age || csm.oneLiner) ? { age: age ? age.age : null, line: csm.oneLiner || '' } : null,
    reviews: (m.Review || []).filter(r => r.text).map(r => ({
      critic: r.tag || '', source: r.source || '', text: r.text,
      fresh: /fresh|upright/.test(r.image || '') ? true : /rotten|spilled/.test(r.image || '') ? false : null,
    })),
  };
}

const detailId = item => (item.type === 'movie' || item.type === 'show' ? discoverId(item) : null);

// Known now: the record, null (none), or undefined (not asked yet / on its way).
export function cachedDetails(item) {
  const id = detailId(item);
  if (!id) return null;
  const v = detailCache.get(id);
  return v && typeof v.then === 'function' ? undefined : v;
}

export async function metadata(id) {
  if (!id || !session.token) return null;
  const json = await request(DISCOVER + '/library/metadata/' + id, { token: session.token, params: { includeReviews: 1 } });
  const m = json && json.MediaContainer && json.MediaContainer.Metadata && json.MediaContainer.Metadata[0];
  if (!m) return null;
  const d = readDetails(json, m.type);
  detailCache.set(id, d);
  saveAward(id, d.awards);
  saveCritic(id, d.critic);
  return Object.assign({}, m, { remote: true, missing: true, ratingKey: 'discover:' + (m.ratingKey || id) });
}

export function loadDetails(item) {
  const id = detailId(item);
  if (!id) return Promise.resolve(null);
  if (!detailCache.has(id)) {
    detailCache.set(id, request(DISCOVER + '/library/metadata/' + id, { token: session.token, params: { includeReviews: 1 } }).then(json => {
      const d = readDetails(json, item.type);
      detailCache.set(id, d);
      saveAward(id, d.awards);
      saveCritic(id, d.critic);
      return d;
    }, () => { detailCache.set(id, null); return null; }));
  }
  return Promise.resolve(detailCache.get(id));
}

// The focused title's record, once focus has rested on it: its advisory, ratings
// and awards are ready before OK is pressed. A move cancels the wait.
let warmTimer = 0;
export function warmDetails(item) {
  clearTimeout(warmTimer);
  if (!item || !detailId(item)) return;
  warmTimer = setTimeout(() => { if (!isFast()) loadDetails(item).catch(() => {}); }, 260);
}

// A film's Oscars or a show's Emmys, from memory or the persistent disk cache.
export function cachedAwards(item) {
  if (item.type !== 'movie' && item.type !== 'show') return null;
  const d = cachedDetails(item);
  if (d !== undefined) return d && d.awards;
  const id = detailId(item);
  if (!id) return null;
  const disk = readAwardsDisk();
  if (!(id in disk)) return undefined;
  const v = disk[id];
  return v ? { kind: item.type === 'movie' ? 'oscar' : 'emmy', wins: v[0], nominations: v[1] } : null;
}

export function loadAwards(item) {
  if (item.type !== 'movie' && item.type !== 'show') return Promise.resolve(null);
  const cached = cachedAwards(item);
  if (cached !== undefined) return Promise.resolve(cached);
  return loadDetails(item).then(d => d && d.awards);
}

export function cachedCriticRating(item) {
  if (item.type !== 'movie' && item.type !== 'show') return null;
  const d = cachedDetails(item);
  if (d !== undefined) return d && d.critic;
  const id = detailId(item);
  if (!id) return null;
  const disk = readCriticDisk();
  if (!(id in disk)) return undefined;
  return disk[id] > 0 ? disk[id] : null;
}

export function loadCriticRating(item) {
  if (item.type !== 'movie' && item.type !== 'show') return Promise.resolve(null);
  const cached = cachedCriticRating(item);
  if (cached !== undefined) return Promise.resolve(cached);
  return loadDetails(item).then(d => d && d.critic);
}

export function clearAwardsCache() {
  if (awardsSaveTimer) { clearTimeout(awardsSaveTimer); awardsSaveTimer = 0; }
  awardsDisk = {};
  criticDisk = {};
  awardsWarmed = false;
  store.set('awardsCache', undefined);
  store.set('criticCache', undefined);
}

// Background warmer: walks all enabled servers' movie and TV libraries once
// per startup and fills in any missing awards entries gently.
let awardsWarmed = false;
export async function warmAwards() {
  if (awardsWarmed || !session.server || !session.token) return;
  awardsWarmed = true;
  const servers = [session.server].concat(session.shared || []).filter(Boolean);
  const disk = readAwardsDisk();
  const critic = readCriticDisk();
  const seen = new Set();
  const todo = [];
  for (const srv of servers) {
    const secs = await srv.sections().catch(() => []);
    for (const sec of secs) {
      if (sec.type !== 'movie' && sec.type !== 'show') continue;
      const r = await srv.items(sec.key, 0, 2000, { sort: 'titleSort' }).catch(() => null);
      for (const it of (r && r.items) || []) {
        const id = detailId(it);
        if (id && (!(id in disk) || !(id in critic)) && !seen.has(id)) { seen.add(id); todo.push(it); }
      }
    }
  }
  if (!todo.length) return;
  let idx = 0;
  const worker = async () => {
    while (idx < todo.length) {
      const it = todo[idx++];
      await loadDetails(it).catch(() => null);
      await new Promise(r => setTimeout(r, 150));
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, todo.length) }, worker));
}

// --- Plex users' reviews (community.plex.tv) ---------------------------------
// Public reviews of a title in Plex's order (TOP: the most commented and
// liked first), as Plex's apps show them: [{ author, avatar, date, rating
// (0–10 or null), text, spoilers, id, comments, reactions }].
const COMMUNITY = 'https://community.plex.tv/api';
const REVIEWS_QUERY = 'query($id: ID!, $n: PaginationInt!) { metadataReviews(metadataID: $id, type: TOP, first: $n) { nodes { ' +
  '... on ActivityReview { id date message rating hasSpoilers commentCount reactionsCount userV2 { username displayName avatar } } ' +
  '... on ActivityWatchReview { id date message rating hasSpoilers commentCount reactionsCount userV2 { username displayName avatar } } } } }';
const userReviewCache = new Map();
const activityCache = new Map();

function community(query, variables) {
  return fetch(COMMUNITY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Plex-Token': session.token },
    body: JSON.stringify({ query, variables }),
  }).then(r => r.json()).then(json => json.data || {});
}
const userName = u => (u && (u.displayName || u.username)) || 'Plex user';
const count = v => parseInt(v, 10) || 0; // reactionsCount comes as a string

export function userReviews(item, n = 20) {
  const id = item.type === 'movie' || item.type === 'show' ? discoverId(item) : null;
  if (!id) return Promise.resolve([]);
  if (!userReviewCache.has(id)) {
    userReviewCache.set(id, community(REVIEWS_QUERY, { id, n }).then(d => ((d.metadataReviews || {}).nodes || [])
      .filter(r => r && r.message)
      .map(r => ({
        author: userName(r.userV2), avatar: r.userV2 && r.userV2.avatar, date: r.date, rating: r.rating, text: r.message,
        spoilers: !!r.hasSpoilers, id: r.id, comments: count(r.commentCount), reactions: count(r.reactionsCount),
      })), () => { userReviewCache.delete(id); return []; }));
  }
  return userReviewCache.get(id);
}

// A title's reviews as its page shows them (Settings → Appearance → Reviews):
// Plex users' (newest first) and Rotten Tomatoes critics' quotes, both, one
// of them, or none. Each { type: 'review', author, text, rating?, critic?… }.
export async function reviewsFor(item) {
  const which = pref('reviews');
  if (which === 'off' || (item.type !== 'movie' && item.type !== 'show')) return [];
  const [users, details] = await Promise.all([
    which === 'critics' ? [] : userReviews(item).catch(() => []),
    which === 'users' ? null : loadDetails(item).catch(() => null),
  ]);
  const critics = ((details && details.reviews) || []).map(r => ({ type: 'review', critic: true, author: r.critic || r.source, source: r.critic ? r.source : 'Rotten Tomatoes', text: r.text, fresh: r.fresh }));
  return users.map(r => Object.assign({ type: 'review' }, r)).concat(critics);
}

// The comments under a review, oldest first: [{ author, avatar, date, text, reactions }].
export function reviewComments(review) {
  if (!review.id || !review.comments) return Promise.resolve([]);
  return community('query($id: ID!) { activityComments(id: $id, first: 50) { nodes { id date message reactionsCount user { username displayName avatar } } } }', { id: review.id })
    .then(d => ((d.activityComments || {}).nodes || []).filter(c => c && c.message)
      .map(c => ({ author: userName(c.user), avatar: c.user && c.user.avatar, date: c.date, text: c.message, reactions: count(c.reactionsCount) })), () => []);
}

// You and your friends with a title: who watched it or put it on their
// Watchlist, newest first (Settings → Title pages → Activity from you and
// friends): [{ name, avatar, date, watched }].
// "S2 · E3" for an episode in the feed, else ''.
const watchedEpisode = m => (m && m.type === 'EPISODE' && m.index ? 'S' + ((m.parent && m.parent.index) || 0) + ' · E' + m.index : '');

export function activity(item) {
  const id = item.type === 'movie' || item.type === 'show' ? discoverId(item) : null;
  if (!id) return Promise.resolve([]);
  if (!activityCache.has(id)) {
    // A show's episodes count too; without them if plex.tv won't have it.
    const ask = more => community('query($id: ID!) { activityFeed(first: ' + (more ? '40, includeDescendants: true' : '20') + ', metadataID: $id) { nodes { __typename date userV2 { username displayName avatar }'
      + (more ? ' ... on ActivityWatchHistory { metadataItem { type index parent { index } } }' : '') + ' } } }', { id });
    activityCache.set(id, ask(item.type === 'show').then(d => (d.activityFeed || item.type !== 'show' ? d : ask(false)))
      .then(d => ((d.activityFeed || {}).nodes || [])
        .filter(a => a && (a.__typename === 'ActivityWatchHistory' || a.__typename === 'ActivityWatchlist'))
        .map(a => ({ name: userName(a.userV2), avatar: a.userV2 && a.userV2.avatar, date: a.date, watched: a.__typename === 'ActivityWatchHistory', episode: watchedEpisode(a.metadataItem) })),
      () => { activityCache.delete(id); return []; }));
  }
  return activityCache.get(id);
}

// Recent Watchlist additions from you and your Plex friends, newest first:
// [{ name, avatar, date, item: { id, type, title, year, thumb, guid } }].
const WL_ACT_FIELDS = 'nodes { __typename date userV2 { username displayName avatar } ... on ActivityWatchlist { metadataItem { id type title year images { coverPoster } } } }';
export async function watchlistActivity(n = 40) {
  let d = await community('query($n: PaginationInt!) { activityFeed(first: $n, types: [WATCHLIST]) { ' + WL_ACT_FIELDS + ' } }', { n }).catch(() => ({}));
  if (!d.activityFeed) d = await community('query($n: PaginationInt!) { activityFeed(first: $n) { ' + WL_ACT_FIELDS + ' } }', { n }).catch(() => ({}));
  return ((d.activityFeed || {}).nodes || [])
    .filter(a => a && a.__typename === 'ActivityWatchlist' && a.metadataItem && a.metadataItem.id && a.metadataItem.title)
    .map(a => {
      const m = a.metadataItem;
      const type = m.type === 'SHOW' ? 'show' : 'movie';
      return {
        name: userName(a.userV2), avatar: a.userV2 && a.userV2.avatar, date: a.date,
        item: { id: m.id, type, title: m.title, year: m.year, thumb: (m.images && m.images.coverPoster) || '', guid: 'plex://' + type + '/' + m.id },
      };
    });
}

// What you and your Plex friends watched lately, newest first, in the same
// shape; an episode as its show, with `episode` ("S2 · E3"). Each person's
// latest per title. Friends who keep their watch history private aren't in it.
export async function watchActivity(n = 100) {
  const fields = 'nodes { __typename date userV2 { username displayName avatar } ... on ActivityWatchHistory { metadataItem { id type title year index images { coverPoster } parent { index } grandparent { key title images { coverPoster } } } } }';
  const d = await community('query($n: PaginationInt!) { activityFeed(first: $n, types: [WATCH_HISTORY]) { ' + fields + ' } }', { n });
  const seen = {};
  return ((d.activityFeed || {}).nodes || []).filter(a => a && a.__typename === 'ActivityWatchHistory' && a.metadataItem).map(a => {
    const m = a.metadataItem;
    const show = m.type === 'EPISODE' ? m.grandparent : null;
    const id = show ? String(show.key || '').split('/').pop() : m.id;
    const type = m.type === 'MOVIE' ? 'movie' : show || m.type === 'SHOW' ? 'show' : '';
    const of = show || m;
    return {
      name: userName(a.userV2), avatar: a.userV2 && a.userV2.avatar, date: a.date, episode: watchedEpisode(m),
      item: { id, type, title: of.title, year: show ? undefined : m.year, thumb: (of.images && of.images.coverPoster) || '', guid: 'plex://' + type + '/' + id },
    };
  }).filter(a => {
    const k = a.name + '|' + a.item.id;
    return a.item.id && a.item.type && a.item.title && !seen[k] && (seen[k] = true);
  });
}

// --- Missing seasons and episodes (Settings → Appearance → Missing seasons
// and episodes). Discover lists a show's seasons and a season's episodes by
// the library item's plex:// guid; what's aired there and not in the
// library is shown greyed in its place.
const childCache = new Map();
onUserChange(() => [detailCache, userReviewCache, activityCache, childCache].forEach(m => m.clear()));

function plexId(guid) {
  const m = /^plex:\/\/[a-z]+\/([0-9a-f]{24})$/.exec(guid || '');
  return m ? m[1] : null;
}

// Discover pages 20 at a time unless asked for more. null: no answer.
function childrenOf(guid) {
  const id = plexId(guid);
  if (!id) return Promise.resolve(null);
  if (!childCache.has(id)) {
    childCache.set(id, request(DISCOVER + '/library/metadata/' + id + '/children', {
      token: session.token, params: { 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 300 },
    }).then(json => (json.MediaContainer || {}).Metadata || [], () => { childCache.delete(id); return null; }));
  }
  return childCache.get(id);
}

// A season Discover lists nothing for under its own guid (another agent's
// guid, or local:// after Plex lost its match) is found by its number in
// the show's list.
export async function listed(parent) {
  let all = (await childrenOf(parent.guid)) || [];
  if (!all.length && parent.type === 'season' && parent.index != null) {
    const other = ((await childrenOf(parent.parentGuid)) || []).find(s => s.index === parent.index && s.guid !== parent.guid);
    if (other) all = (await childrenOf(other.guid)) || [];
  }
  return all;
}

// Drops a parent's list: the library check goes through every show, too many
// to keep.
export function forgetListed(guid) {
  childCache.delete(plexId(guid));
}

function today() {
  const d = new Date();
  const two = n => (n < 10 ? '0' : '') + n;
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
}

// Aired seasons (of a show) or episodes (of a season) Discover has that
// `have` doesn't, marked missing: true. Had when the guid or the number
// matches (a library matched by an older agent has other guids for the same
// seasons). A missing season gives all its aired episodes.
// always: whatever Settings says (the library check). specials: a missing
// Specials season counts too.
export async function missing(parent, have, { always = false, specials = false } = {}) {
  if (!parent || (!always && !pref('showMissing') && !parent.missing)) return [];
  const all = await listed(parent);
  const owned = {};
  const numbers = {};
  have.forEach(it => { if (it.guid) owned[it.guid] = true; if (it.index != null) numbers[it.index] = true; });
  const day = today();
  const year = new Date().getFullYear();
  return all.filter(it => {
    if (!it.guid || owned[it.guid] || numbers[it.index]) return false;
    if (it.type === 'episode') return (it.originallyAvailableAt || '9999') <= day;
    // Seasons have no date, only a year. A missing Specials season isn't a gap.
    return it.type === 'season' && (it.index > 0 || (specials && it.index === 0)) && (it.year || 9999) <= year && it.leafCount !== 0;
  }).map(it => {
    const m = {
      missing: true, ratingKey: 'missing:' + it.ratingKey, guid: it.guid, type: it.type, title: it.title,
      summary: it.summary, index: it.index, year: it.year, duration: it.duration, leafCount: it.leafCount,
      originallyAvailableAt: it.originallyAvailableAt, thumb: it.thumb, UltraBlurColors: parent.UltraBlurColors,
    };
    if (it.type === 'season') {
      // What the season page needs from the library's show.
      Object.assign(m, {
        parentTitle: parent.title, parentGuid: parent.guid, parentRatingKey: parent.ratingKey,
        art: parent.art, parentThumb: parent.thumb, parentTheme: parent.theme, thumb: it.thumb || parent.thumb,
      });
    } else {
      Object.assign(m, {
        parentIndex: it.parentIndex != null ? it.parentIndex : parent.index,
        parentRatingKey: parent.missing ? null : parent.ratingKey,
        grandparentTitle: it.grandparentTitle || parent.parentTitle,
        grandparentRatingKey: parent.parentRatingKey,
        grandparentArt: parent.parentArt || parent.art, grandparentThumb: parent.parentThumb,
        grandparentTheme: parent.parentTheme, missingSeason: parent,
      });
    }
    return m;
  });
}

// The library's items with the missing ones in their places, by number;
// Specials (0) and unnumbered ones last.
export function merged(have, gaps) {
  if (!gaps.length) return have;
  const rank = i => (i == null ? 1e9 : i === 0 ? 1e9 - 1 : i);
  return have.map((it, i) => [rank(it.index), 0, i, it]).concat(gaps.map((it, i) => [rank(it.index), 1, i, it]))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map(x => x[3]);
}

// A title's neighbours in Plex's catalogue: [{ title, items }] (titles not
// necessarily in the library, as tiles: remote).
const RELATED = [['more-from-credits', 'More from this cast & crew'], ['similarTitles', 'You might also like']];
export async function related(item) {
  const id = detailId(item);
  if (!id) return [];
  const lists = await Promise.all(RELATED.map(([key, title]) =>
    request(DISCOVER + '/library/metadata/' + id + '/' + key, { token: session.token })
      .then(json => ({ title, items: ((json.MediaContainer || {}).Metadata || [])
        .filter(m => m.type === 'movie' || m.type === 'show')
        .map(m => ({ type: m.type, title: m.title, year: m.year, thumb: m.thumb, art: m.art, summary: m.summary,
          guid: m.guid || 'plex://' + m.type + '/' + m.ratingKey, ratingKey: 'discover:' + m.ratingKey,
          sub: m.year ? String(m.year) : '', remote: true })) }), () => null)));
  return lists.filter(l => l && l.items.length);
}

// A title's trailer in Plex's catalogue (for titles not in the library), as
// an item the player plays from its link (streamUrl). Discover's link
// redirects to Plex's video CDN, which AVPlay can't follow: it's opened here
// and the address it lands on is played. null: none.
const trailerCache = new Map();
export function discoverTrailer(id) {
  if (!id) return Promise.resolve(null);
  if (!trailerCache.has(id)) {
    trailerCache.set(id, request(DISCOVER + '/library/metadata/' + id + '/extras', { token: session.token }).then(json => {
      const list = ((json && json.MediaContainer) || {}).Metadata || [];
      const t = list.find(m => m.subtype === 'trailer');
      const part = t && t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
      return part && part.key ? Object.assign({}, t, { partPath: part.key }) : null;
    }).catch(() => null));
  }
  return trailerCache.get(id);
}

// The 24-hex Discover id of the movie or show a trailer clip belongs to,
// read synchronously from whatever parent fields Plex included on the clip.
const HEX24 = /([0-9a-f]{24})$/;
export function clipParentId(w) {
  if (!w) return null;
  for (const g of [w.parentGuid, w.grandparentGuid, w.guid]) {
    const m = /^plex:\/\/(movie|show)\/([0-9a-f]{24})$/.exec(g || '');
    if (m) return m[2];
  }
  for (const k of [w.parentRatingKey, w.grandparentRatingKey, w.parentKey, w.grandparentKey]) {
    const m = HEX24.exec(String(k || ''));
    if (m) return m[1];
  }
  return null;
}

// A season's trailer is often just called "Season 5".
export const isSeasonName = t => /^(season|series)\s+\d+\b/i.test(t || '');

// The show a season's trailer is for: named on the clip, or else on the record
// of the season or show it belongs to. '': not known.
const clipRecords = new Map(); // path → its record, asked for once
export async function clipShowTitle(w) {
  const named = m => [m.grandparentTitle, m.parentTitle, m.type === 'show' ? m.title : ''].find(t => t && !isSeasonName(t)) || '';
  const parents = m => [m.grandparentGuid, m.parentGuid, m.grandparentKey, m.parentKey, m.grandparentRatingKey, m.parentRatingKey]
    .map(k => (/[0-9a-f]{24}/.exec(String(k || '')) || [])[0]).filter(Boolean);
  const read = path => {
    if (!clipRecords.has(path)) {
      clipRecords.set(path, request(DISCOVER + path, { token: session.token })
        .then(json => (((json || {}).MediaContainer || {}).Metadata || [])[0] || {}, () => { clipRecords.delete(path); return {}; }));
    }
    return clipRecords.get(path);
  };
  const fromParents = async m => {
    for (const id of new Set(parents(m))) {
      const name = named(await read('/library/metadata/' + id));
      if (name) return name;
    }
    return '';
  };
  const known = named(w) || await fromParents(w);
  if (known || !w.ratingKey) return known;
  const full = await read('/library/metadata/' + w.ratingKey);
  return named(full) || fromParents(full);
}

// Same as clipParentId, falling back to the clip's full Discover metadata or
// a Discover title search when the hub entry omitted the parent reference.
export async function clipTitleId(w) {
  const direct = clipParentId(w);
  if (direct) return direct;
  if (!w || !session.token) return null;
  const clipPath = w.key || (w.ratingKey ? '/library/metadata/' + w.ratingKey : '');
  if (clipPath) {
    const json = await request(DISCOVER + clipPath, { token: session.token }).catch(() => null);
    const full = json && json.MediaContainer && json.MediaContainer.Metadata && json.MediaContainer.Metadata[0];
    const fromFull = clipParentId(full);
    if (fromFull) return fromFull;
  }
  const cleanTitle = String(w.parentTitle || w.grandparentTitle || w.title || '')
    .replace(/\s*[-–—:|]\s*(official\s+)?(teaser\s+|final\s+|red\s+band\s+)?(trailer|clip|preview|sneak\s+peek).*$/i, '')
    .trim();
  if (!cleanTitle) return null;
  const res = await search(cleanTitle, 5).catch(() => null);
  const hit = res && res.titles && (res.titles.find(t => (t.title || '').toLowerCase() === cleanTitle.toLowerCase()) || res.titles[0]);
  return hit ? discoverId(hit) : null;
}

// Where a catalogue trailer actually plays from (its CDN playlist).
export async function trailerStream(t) {
  const res = await fetch(DISCOVER + t.partPath + (t.partPath.indexOf('?') < 0 ? '?' : '&') + 'X-Plex-Token=' + encodeURIComponent(session.token));
  if (!res.ok) throw new Error('trailer: ' + res.status);
  return res.url;
}

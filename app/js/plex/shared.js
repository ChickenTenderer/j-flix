// Servers other people share with you, browsed beside your own. plex.tv lists
// them with your servers (owned: false, sourceTitle: the owner); each has its
// own address and token, and nothing is merged on Plex's side, so J-FLIX asks
// each one and puts their Home rows together (mergeHubs).
//
// Which ones: Settings → Server turns each on (off at first). Dev builds can
// add a pretend one, tools/fakeserver.py: a copy of your own server under
// another name, owner and id, set with __ss.fakeShared('http://<mac>:8791').
import { DEV } from '../config.js';
import { isTizen } from '../platform/tizen.js';
import { session, setShared, serverOf } from '../session.js';
import { Server } from './server.js';
import { getServers, connect } from './auth.js';
import * as store from '../util/store.js';
import { log, warn } from '../util/log.js';

export const FAKE_ID = 'aaaabbbbccccddddeeeeffff0000111122223333';

const offKey = () => 'sharedOff:' + ((session.user && session.user.uuid) || '');
export const sharedOn = id => !(store.get(offKey(), null) || {})[id];
export const anySharedOn = () => true;
export function setSharedOn(id, on) {
  const m = Object.assign({}, store.get(offKey(), null) || {});
  if (on) delete m[id]; else m[id] = true;
  store.set(offKey(), Object.keys(m).length ? m : undefined);
}

// The pretend server, as plex.tv would list it: owned by "friend", reached at
// the proxy, with your own server's token (the proxy passes it on).
function fakeResource() {
  const uri = (DEV || !isTizen) && store.get('devFakeServer');
  if (!uri || !session.server) return null;
  const u = /^http:\/\/([^/:]+):(\d+)/.exec(uri);
  if (!u) return null;
  return {
    name: 'nas-home', sourceTitle: 'friend', owned: false, provides: 'server', clientIdentifier: FAKE_ID,
    accessToken: session.server.token, httpsRequired: false,
    connections: [{ protocol: 'http', address: u[1], port: +u[2], uri, local: true, relay: false }],
  };
}

// Every other server on this account (owned or shared), for connecting beside
// the primary server and toggling in Settings.
export async function listShared() {
  const all = await getServers(session.token).catch(e => { warn('shared: no server list', e.message); return []; });
  const fake = fakeResource();
  return all.filter(r => !session.server || r.clientIdentifier !== session.server.id)
    .concat(fake ? [fake] : []);
}

let connecting = null, rerun = null, pollTimer = 0;
const POLL_MS = 60 * 1000;
const listeners = [];
export function onSharedChange(fn) { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); }

function ensurePolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    if (session.token && session.server && !document.hidden) connectShared();
  }, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && session.token && session.server) connectShared();
  });
}

// Reach the ones turned on; the rest drop out. Each that can't be reached is
// left out until next time (Home just shows yours). Asked again while one is
// on its way (a switch flipped in Settings meanwhile): one more run after it.
export function connectShared() {
  ensurePolling();
  if (connecting) return rerun || (rerun = connecting.then(() => { rerun = null; return connectShared(); }));
  connecting = (async () => {
    const want = (await listShared()).filter(r => sharedOn(r.clientIdentifier));
    const got = await Promise.all(want.map(async r => {
      try {
        const uri = await connect(r);
        return new Server({ uri, token: r.accessToken, name: r.name, id: r.clientIdentifier, owner: r.sourceTitle || r.name });
      } catch (e) {
        warn('shared: could not reach', r.name, e.message);
        return null;
      }
    }));
    const list = got.filter(Boolean);
    const before = session.shared.map(s => s.id + s.uri).join();
    setShared(list);
    log('shared servers:', list.length ? list.map(s => s.name + ' (' + s.owner + ')').join(', ') : 'none');
    if (list.map(s => s.id + s.uri).join() !== before) listeners.slice().forEach(fn => fn());
    return list;
  })().finally(() => { connecting = null; });
  return connecting;
}

// --- Home -------------------------------------------------------------------

// Each shared server's Home rows (empty when it doesn't answer).
// Any title that also exists on the primary server is swapped for the primary
// copy (so it plays from the primary server and never shows the friends icon).
export function sharedHubs() {
  return Promise.all(session.shared.map(s => s.hubs().then(hubs => ({ server: s, hubs }), e => {
    warn('shared: hubs failed', s.name, e.message);
    return null;
  }))).then(list => list.filter(Boolean)).then(async list => {
    await preferPrimary(list);
    list.fresh = await newFromShared(list).catch(e => { warn('shared: new row failed', e.message); return null; });
    return list;
  });
}

// Replace shared-server items with the primary server's own copy whenever the
// primary server has the same title (matched by guid, cached 10m).
async function preferPrimary(list) {
  if (!session.server) return;
  const byGuid = new Map();
  list.forEach(({ hubs }) => hubs.forEach(hb => {
    if (RECENT.test(hb.hubIdentifier)) return; // Recently Added already stays yours
    (hb.Metadata || []).forEach(m => {
      if (m && m.guid && !byGuid.has(m.guid)) byGuid.set(m.guid, null);
    });
  }));
  if (!byGuid.size) return;
  await Promise.all([...byGuid.keys()].map(g =>
    session.server.get('/library/all', { guid: g }, { maxAge: 600000 })
      .then(mc => { byGuid.set(g, mc.Metadata || []); }, () => {})
  ));
  list.forEach(({ hubs }) => hubs.forEach(hb => {
    if (RECENT.test(hb.hubIdentifier) || !hb.Metadata) return;
    hb.Metadata = hb.Metadata.map(m => {
      const hits = m && m.guid && byGuid.get(m.guid);
      const own = hits && hits.find(x => x.type === m.type);
      return own ? combine(own, m) : m;
    });
  }));
}

// "New from friends": what the shared servers added lately that your own
// server doesn't have (asked of it by guid), newest first. A Home row after
// your Recently Added ones; their copies of what you do have stay versions.
export const FRESH_ROW = 'jflix.shared.recent';
const FRESH_MAX = 40;
async function newFromShared(list) {
  // Their whole recently added list (a Home row holds only a dozen), else that row.
  const got = await Promise.all(list.map(({ server, hubs }) => server.page('/library/recentlyAdded', 0, 100, { full: true })
    .then(r => r.items, () => hubs.filter(hb => RECENT.test(hb.hubIdentifier)).flatMap(hb => hb.Metadata || []))));
  // Newest first, and a show once (its newest episode or season), so one
  // series can't fill the row.
  const shows = new Set();
  const items = uniqueTitles([].concat(...got).sort((a, b) => time(b, 'addedAt') - time(a, 'addedAt')), () => false)
    .filter(m => {
      if (m.type !== 'episode' && m.type !== 'season') return m.type === 'movie' || m.type === 'show';
      const show = m.$srv + ':' + (m.grandparentRatingKey || m.parentRatingKey);
      if (shows.has(show)) return false;
      shows.add(show);
      return true;
    });
  const yours = await Promise.all(items.slice(0, FRESH_MAX * 2).map(m => !m.guid ? false
    : session.server.get('/library/all', { guid: m.guid }, { maxAge: 600000 })
      .then(mc => (mc.Metadata || []).some(x => x.type === m.type), () => false)));
  const fresh = items.slice(0, FRESH_MAX * 2).filter((m, i) => !yours[i]).slice(0, FRESH_MAX);
  if (!fresh.length) return null;
  const owners = [...new Set(list.map(({ server }) => server.owner))];
  return {
    hubIdentifier: FRESH_ROW, type: 'mixed', size: fresh.length, Metadata: fresh,
    title: owners.length === 1 ? 'New from ' + owners[0] : 'New from friends',
  };
}

// What makes two servers' titles the same film or episode, any one being
// enough: the Plex guid; the IMDb, TMDB or TVDB id in an older agent's guid
// (com.plexapp.agents.imdb://tt…, which a server not moved to Plex's own
// agent still has; an episode's or season's with its path, show/season/
// episode); else the kind, title and year (an episode: its show, season and
// number). Guids for unmatched titles (local://, the agents' none://) are
// numbered per server, so they say nothing across servers.
const norm = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export function titleKeys(m) {
  if (!m || (m.type !== 'movie' && m.type !== 'show' && m.type !== 'episode' && m.type !== 'season')) return [];
  const keys = [];
  const g = String(m.guid || '');
  if (g && !/^local:|agents\.none:/.test(g)) keys.push(g.replace(/\?.*$/, ''));
  const legacy = /(imdb|themoviedb|tmdb|thetvdb|tvdb):\/\/([^?]+)/.exec(g);
  if (legacy) keys.push({ imdb: 'imdb', themoviedb: 'tmdb', tmdb: 'tmdb', thetvdb: 'tvdb', tvdb: 'tvdb' }[legacy[1]] + '://' + legacy[2] + ':' + m.type);
  (m.Guid || []).forEach(x => x && x.id && keys.push(x.id + ':' + m.type));
  if (m.type === 'episode') {
    if (m.grandparentTitle && m.index != null) keys.push(['ep', norm(m.grandparentTitle), m.parentIndex, m.index].join(':'));
  } else if (m.type === 'season') {
    if (m.parentTitle && m.index != null) keys.push(['season', norm(m.parentTitle), m.index].join(':'));
  } else if (m.title && m.year) {
    keys.push([m.type, norm(m.title), m.year].join(':'));
  }
  return keys;
}

export const sameTitle = (a, b) => { const k = new Set(titleKeys(a)); return titleKeys(b).some(x => k.has(x)); };

// One title standing for its copies on other servers: the kept copy, with
// the others in $copies (for Mark as watched on all of them) and the watch
// state across them: watched when any is, and the place in the one watched
// last (each server keeps its own; this is what the tile and page show).
function combine(kept, other) {
  const copies = (kept.$copies || []).concat([{ $srv: other.$srv, ratingKey: other.ratingKey }], other.$copies || [])
    .filter(c => c.$srv !== kept.$srv);
  const out = Object.assign({}, kept, { $copies: copies });
  if ((other.viewCount || 0) > (out.viewCount || 0)) out.viewCount = other.viewCount;
  if ((other.viewedLeafCount || 0) > (out.viewedLeafCount || 0)) out.viewedLeafCount = other.viewedLeafCount;
  if (time(other, 'lastViewedAt') > time(out, 'lastViewedAt')) {
    out.lastViewedAt = other.lastViewedAt;
    out.viewOffset = other.viewOffset; // none: it was finished there
  }
  return out;
}

// One tile per title: a title on more than one server keeps the copy
// `better` picks, your own server's unless told otherwise. What can't be
// told apart (home videos without a year) is never merged.
const mine = m => serverOf(m) === session.server;
function uniqueTitles(list, better = (a, b) => mine(a) && !mine(b)) {
  const at = new Map();
  const out = [];
  list.forEach(m => {
    const keys = titleKeys(m);
    const i = keys.map(k => at.get(k)).find(x => x !== undefined);
    if (i === undefined) { keys.forEach(k => at.set(k, out.length)); out.push(m); return; }
    keys.forEach(k => { if (!at.has(k)) at.set(k, i); });
    out[i] = better(m, out[i]) ? combine(m, out[i]) : combine(out[i], m);
  });
  return out;
}

const CONTINUE = /continue|ondeck/i;
const RECENT = /recent/i;
const time = (m, field) => +(m[field] || 0);

// Your Home rows with the shared servers' put in: a row both have (Continue
// Watching…) becomes one, newest first; Recently Added stays yours, and what
// they added that you don't have is New from friends (sharedHubs). Other rows
// of theirs stay out (their own recommendations would crowd Home).
export function mergeHubs(own, others) {
  if (!others.length) return own;
  const out = own.map(hb => Object.assign({}, hb));
  const byId = new Map(out.map(hb => [hb.hubIdentifier, hb]));
  others.forEach(({ server, hubs }) => hubs.forEach(hb => {
    const mineHub = byId.get(hb.hubIdentifier);
    if (mineHub && RECENT.test(hb.hubIdentifier)) {
      // Your Recently Added stays yours: their copy of a title in it is a version.
      mineHub.Metadata = (mineHub.Metadata || []).map(m => {
        const theirs = (hb.Metadata || []).find(x => sameTitle(x, m));
        return theirs ? combine(m, theirs) : m;
      });
    } else if (mineHub) {
      const resume = CONTINUE.test(hb.hubIdentifier);
      const field = resume ? 'lastViewedAt' : 'addedAt';
      const size = Math.max((mineHub.Metadata || []).length, (hb.Metadata || []).length);
      const sorted = (mineHub.Metadata || []).concat(hb.Metadata || []).sort((a, b) => time(b, field) - time(a, field));
      // Always prefer your primary server's copy; combine() keeps the latest watch progress.
      mineHub.Metadata = uniqueTitles(sorted).slice(0, size);
      mineHub.size = mineHub.Metadata.length;
    }
  }));
  // New from friends after your last Recently Added row (else at the end).
  if (others.fresh) {
    const last = out.map(hb => RECENT.test(hb.hubIdentifier)).lastIndexOf(true);
    out.splice(last < 0 ? out.length : last + 1, 0, others.fresh);
  }
  return out.filter(hb => !hb.Metadata || hb.Metadata.length);
}

// --- Search -----------------------------------------------------------------

// Every server's results for q, a kind (Movies, Shows, People…) in one row:
// yours first, then theirs, each title once.
export async function searchAll(q) {
  const servers = [session.server].concat(session.shared);
  const lists = await Promise.all(servers.map((s, i) => s.search(q).catch(e => {
    if (!i) throw e; // your own server failing is still a failed search
    warn('shared: search failed', s.name, e.message);
    return [];
  })));
  const out = [];
  const byId = new Map();
  lists.forEach(hubs => hubs.forEach(hb => {
    const have = byId.get(hb.hubIdentifier);
    if (!have) {
      const copy = Object.assign({}, hb);
      byId.set(hb.hubIdentifier, copy);
      out.push(copy);
    } else if (hb.Metadata) {
      have.Metadata = uniqueTitles((have.Metadata || []).concat(hb.Metadata));
      have.size = have.Metadata.length;
    } else if (hb.Directory) {
      have.Directory = (have.Directory || []).concat(hb.Directory);
    }
  }));
  return out;
}

// --- A title's other copies ---------------------------------------------------

// The same movie or episode on your other servers (yours and the shared ones,
// not the one `item` came from), with its versions: what the title page
// offers beside its own versions. Each is { server, item }.
export async function otherCopies(item) {
  if (!item || !item.guid || (item.type !== 'movie' && item.type !== 'episode')) return [];
  const from = serverOf(item);
  const servers = [session.server].concat(session.shared).filter(s => s && s !== from);
  const found = await Promise.all(servers.map(async server => {
    try {
      const mc = await server.get('/library/all', { guid: item.guid }, { maxAge: 300000 });
      let hit = (mc.Metadata || []).find(m => m.type === item.type);
      // Another agent's guid on that server: a movie found by its title and year.
      if (!hit && item.type === 'movie') {
        const hubs = await server.search(item.title);
        hit = hubs.filter(hb => hb.type === 'movie').flatMap(hb => hb.Metadata || []).find(m => sameTitle(m, item));
      }
      // An episode likewise: its show by title, then the same season and number.
      if (!hit && item.type === 'episode' && item.grandparentTitle && item.parentIndex != null && item.index != null) {
        const hubs = await server.search(item.grandparentTitle);
        const show = hubs.filter(hb => hb.type === 'show').flatMap(hb => hb.Metadata || [])
          .find(m => norm(m.title) === norm(item.grandparentTitle));
        const season = show && (await server.children(show.ratingKey)).find(m => m.index === item.parentIndex);
        hit = season && (await server.children(season.ratingKey)).find(m => m.index === item.index);
      }
      if (!hit) return null;
      const full = await server.metadata(hit.ratingKey);
      return full && full.Media && full.Media.length ? { server, item: full } : null;
    } catch (e) {
      warn('shared: copy lookup failed', server.name, e.message);
      return null;
    }
  }));
  return found.filter(Boolean);
}

// --- Libraries ----------------------------------------------------------------

// The shared servers' Movies and TV libraries (none from one that doesn't answer).
export function sharedSections() {
  return Promise.all(session.shared.map(s => s.sections().catch(e => {
    warn('shared: libraries failed', s.name, e.message);
    return [];
  }))).then(lists => [].concat(...lists));
}

// Each shared server's colour, for the dot on its titles' posters: the
// order they were turned on in, so a second server never takes the first's.
const COLOURS = ['#4FA3E3', '#E36FA8', '#5CC48A', '#E8B04A', '#9C82E8', '#E3725B'];
export function serverColour(server) {
  const i = session.shared.indexOf(server);
  return i < 0 ? '' : COLOURS[i % COLOURS.length];
}

// A shared server's people icon, filled with its colour: on posters, at the
// end of menu rows and on a title page's chip, it says whose it is.
export const PEOPLE = '<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="9" cy="8" r="3.6"/><path d="M2.6 19.4c.6-3.6 3.1-5.8 6.4-5.8s5.8 2.2 6.4 5.8a.8.8 0 0 1-.8.9H3.4a.8.8 0 0 1-.8-.9z"/>'
  + '<circle cx="16.6" cy="8.6" r="2.9"/><path d="M16.2 13.6c3 .1 5 2 5.4 5a.8.8 0 0 1-.8.9h-3.6c-.2-2.4-1-4.4-2.4-5.6.4-.2.9-.3 1.4-.3z"/></g></svg>';
export const serverDot = server => '<span class="owner-icon" style="color:' + serverColour(server) + '">' + PEOPLE + '</span>';

// A library's name with its owner when it's someone else's: "Film Club · friend".
export function sectionLabel(section) {
  const s = serverOf(section);
  return s === session.server ? section.title : section.title + ' · ' + (s.owner || s.name);
}

const PAGE = 500;
const sortTitle = m => String(m.titleSort || m.title || '');

// Every title of these libraries (on any server) in one list, each title once
// (your own copy first): by title, or newest first ('added'). The whole
// libraries are read, a page at a time, without summaries.
export async function mergedLibrary(sections, sort = 'title') {
  const lists = await Promise.all(sections.map(async sec => {
    const server = serverOf(sec);
    const out = [];
    try {
      for (let start = 0; ; start += PAGE) {
        const { total, items } = await server.items(sec.key, start, PAGE, { sort: sort === 'added' ? 'addedAt:desc' : 'titleSort' });
        out.push(...items);
        if (!items.length || out.length >= total) break;
      }
    } catch (e) {
      warn('shared: library failed', sec.title, e.message);
    }
    return out;
  }));
  const all = uniqueTitles([].concat(...lists));
  return sort === 'added'
    ? all.sort((a, b) => time(b, 'addedAt') - time(a, 'addedAt'))
    : all.sort((a, b) => sortTitle(a).localeCompare(sortTitle(b), undefined, { sensitivity: 'base', numeric: true }));
}

// --- Watched on every server ----------------------------------------------------

// The title's copies on the other servers: what Home's merged rows found, else
// asked for (movies and episodes). Each is { server, ratingKey }.
export async function copiesOf(item) {
  if (item.$copies && item.$copies.length) {
    return item.$copies.map(c => ({ server: serverOf(c), ratingKey: c.ratingKey })).filter(c => c.server !== serverOf(item));
  }
  if (!session.shared.length) return [];
  return (await otherCopies(item)).map(c => ({ server: c.server, ratingKey: c.item.ratingKey }));
}

// Mark as watched (or unwatched) on the title's own server and on every copy:
// watched is one fact about you, wherever the file is. (A place part-way
// through stays with the server it was watched on.)
export async function setWatchedEverywhere(item, watched, copies = null) {
  const own = serverOf(item);
  const mark = (server, key) => (watched ? server.scrobble(key) : server.unscrobble(key));
  await mark(own, item.ratingKey);
  own.invalidate();
  const others = copies || await copiesOf(item).catch(() => []);
  await Promise.all(others.map(c => mark(c.server, c.ratingKey).then(() => c.server.invalidate(), e => warn('shared: mark watched failed', c.server.name, e.message))));
  if (others.length) log((watched ? 'watched' : 'unwatched') + ' on ' + (others.length + 1) + ' servers: ' + (item.title || ''));
}

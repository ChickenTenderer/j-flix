// Requests through Seerr (Overseerr / Jellyseerr), as on Apple TV: ask for a
// movie, a show or some of its seasons, see where a request has got to, and a
// Requests row on Home. Settings → Library → Requests. Signing in is the Plex
// account's own: its token goes to Seerr's /auth/plex, so each person
// requests as themselves under Seerr's rules (who may request, what needs
// approval). Seerr keeps that session in a cookie (connect.sid), which the
// TV never sends back: the app runs from file://, so every request to Seerr
// is cross-site and its SameSite=Lax cookie stays home. So after /auth/plex
// says who it is, calls go with Seerr's API key (Settings → Library → Seerr
// API key) and X-API-User: that person's Seerr id, which Seerr treats as
// that person (their permissions, their requests).
//
// Single episodes go to Sonarr (Seerr only asks for whole seasons). Its
// address and API key come from Seerr's settings, which only Seerr's admins
// can read, so only they get "Just this episode".
import { request } from './client.js';
import { session, onUserChange } from '../session.js';
import { pref } from '../util/prefs.js';
import { log, warn } from '../util/log.js';
import { DEV } from '../config.js';

const DISCOVER = 'https://discover.provider.plex.tv';
export const ROW_ID = 'velox.requests';

// Tests (tools/tveval.sh) set __ss.muteTimeline: nothing is asked for then.
const muted = () => DEV && window.__ss && window.__ss.muteTimeline;

// --- Where a title stands --------------------------------------------------
// media: 1 unknown, 2 pending, 3 processing, 4 partly available, 5 available,
// 6 blocklisted, 7 deleted. request (the newest): 1 waiting for approval,
// 2 approved, 3 declined, 4 failed, 5 completed (0: none).

export function requestable(st) {
  return (st.media === 1 || st.media === 7) && [0, 3, 4, 5].indexOf(st.request) >= 0;
}

// "Waiting for approval", "Downloading 45%"…; '' when there's nothing to say.
export function statusLabel(st) {
  if (st.media === 5) return 'Available';
  if (st.media === 6) return 'Blocked';
  if (st.progress != null) return 'Downloading ' + Math.round(st.progress * 100) + '%';
  if (st.media === 4) return 'Partly available';
  if (st.request === 1) return 'Waiting for approval';
  if (st.request === 2) return st.media === 3 ? 'Being found' : 'Approved';
  if (st.request === 3) return st.media === 1 || st.media === 7 ? 'Declined' : '';
  if (st.request === 4) return 'Request failed';
  return st.media === 2 || st.media === 3 ? 'Requested' : '';
}

export function describe(st, fallback) {
  const l = statusLabel(st);
  return l ? l + (st.requestedBy ? '  ·  asked for by ' + st.requestedBy : '') : fallback;
}

// --- Talking to Seerr -------------------------------------------------------

export function base() {
  let u = String(pref('seerrUrl') || '').trim();
  if (!u) return null;
  if (u.indexOf('://') < 0) u = 'http://' + u;
  return u.replace(/\/+$/, '');
}

export const enabled = () => !!pref('requests') && !!base();

const state = { signedFor: null, userId: null, userName: null, admin: false, problem: null, version: 0 };
export const seerrState = state;
const tmdbIds = new Map();

export function reset() {
  state.signedFor = null;
  state.userId = null;
  state.userName = null;
  state.admin = false;
  state.problem = null;
  row.items = [];
  row.for = '';
  row.at = 0;
  sonarr.looked = '';
  state.version++;
}
onUserChange(reset);

class SeerrError extends Error {
  constructor(message, status) { super(message); this.status = status || 0; }
}

const apiKey = () => String(pref('seerrApiKey') || '').trim();

async function raw(path, { method = 'GET', body, as } = {}) {
  const b = base();
  if (!b) throw new SeerrError('No Seerr address in Settings.');
  const who = as && apiKey() ? { 'X-Api-Key': apiKey(), 'X-API-User': String(as) } : {};
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : 0;
  try {
    const res = await fetch(b + '/api/v1' + path, {
      method,
      credentials: 'include',
      headers: Object.assign({ Accept: 'application/json' }, who, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl ? ctrl.signal : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : {}; } catch (e) { json = null; }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

const message = json => (json && typeof json.message === 'string' ? json.message : null);

// Signs in with the Plex token (Seerr makes the account on first use when it
// lets new Plex users in).
export async function signIn() {
  if (!session.token) throw new SeerrError('Not signed in to Plex.');
  const { status, json } = await raw('/auth/plex', { method: 'POST', body: { authToken: session.token } });
  if (status < 200 || status >= 300) {
    const m = message(json) || 'Seerr answered ' + status + '.';
    state.problem = status === 403 ? 'Seerr doesn\'t let this Plex account in (' + m + ').' : m;
    throw new SeerrError(state.problem, status);
  }
  state.userId = json && json.id;
  state.userName = (json && (json.displayName || json.plexUsername || json.username)) || null;
  state.admin = !!(json && (json.permissions & 2)); // ADMIN
  if (!apiKey()) {
    state.problem = 'Seerr needs its API key here first: copy it from Seerr → Settings → General → API Key into Velox\'s Settings → Library → Requests → Seerr API key.';
    throw new SeerrError(state.problem);
  }
  state.signedFor = session.token;
  state.problem = null;
  log('seerr: signed in as', state.userName || '?', 'id', state.userId);
}

// Seerr's answer as it came, signing in first (or again when the session ran out).
async function rawSigned(path, opts = {}) {
  if (state.signedFor !== session.token) await signIn();
  const r = await raw(path, Object.assign({}, opts, { as: state.userId }));
  // A wrong key reads as not signed in.
  if (r.status === 401) state.problem = 'Seerr refused the API key.';
  return r;
}

export async function call(path, opts) {
  const { status, json } = await rawSigned(path, opts);
  if (status < 200 || status >= 300) throw new SeerrError(message(json) || 'Seerr answered ' + status + '.', status);
  return json || {};
}

// --- Titles -----------------------------------------------------------------
// A ref: { type: 'movie' | 'tv', tmdb, season? }.

export function tmdbOf(guids) {
  const g = (guids || []).find(x => /^tmdb:\/\/\d+$/.test(x.id || ''));
  return g ? Number(g.id.slice(7)) : null;
}

function plexId(guid) {
  const m = /^plex:\/\/[a-z]+\/([0-9a-f]{24})$/.exec(guid || '');
  return m ? m[1] : null;
}

async function discoverTmdb(id) {
  try {
    const json = await request(DISCOVER + '/library/metadata/' + id, { token: session.token });
    return tmdbOf((((json.MediaContainer || {}).Metadata || [])[0] || {}).Guid);
  } catch (e) {
    return null;
  }
}

// TMDB's id for a library or Discover title (a season or episode: its show's).
export async function refFor(item) {
  if (item.seerr) return item.seerr;
  const isEp = item.type === 'episode';
  const isPart = isEp || item.type === 'season';
  const type = item.type === 'movie' ? 'movie' : 'tv';
  const season = item.type === 'season' ? item.index : isEp ? item.parentIndex : undefined;
  const done = id => (id ? { type, tmdb: id, season } : null);
  if (!isPart && !item.missing && !item.remote) {
    const own = tmdbOf(item.Guid);
    if (own) return done(own);
  }
  const showGuid = isEp ? item.grandparentGuid || (item.missingSeason && item.missingSeason.parentGuid) : item.type === 'season' ? item.parentGuid : item.guid;
  const cacheKey = showGuid || '';
  if (cacheKey && tmdbIds.has(cacheKey)) return done(tmdbIds.get(cacheKey));
  let id = null;
  // The show (or movie) in the library: its tmdb:// guid.
  const key = isEp ? item.grandparentRatingKey : item.type === 'season' ? item.parentRatingKey : (item.missing || item.remote ? null : item.ratingKey);
  if (key && session.server) {
    const full = await session.server.metadata(key).catch(() => null);
    id = full && tmdbOf(full.Guid);
  }
  // Not there: Plex's online record of it.
  if (!id && plexId(showGuid)) id = await discoverTmdb(plexId(showGuid));
  if (id && cacheKey) tmdbIds.set(cacheKey, id);
  return done(id);
}

const int = v => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const image = (path, size) => (path ? 'https://image.tmdb.org/t/p/' + size + path : null);

// A title's status, or one season's (its own media status and the newest request that has it).
function statusOf(info, season) {
  const st = { media: 1, request: 0, requestedBy: null, requestId: null, progress: null };
  if (!info) return st;
  st.media = int(info.status) || 1;
  if (season != null) {
    const s = (info.seasons || []).find(x => int(x.seasonNumber) === season);
    st.media = (s && int(s.status)) || 1;
  }
  const reqs = (info.requests || []).filter(r => season == null || (r.seasons || []).some(x => int(x.seasonNumber) === season));
  const r = reqs.reduce((a, b) => (!a || (int(b.id) || 0) > (int(a.id) || 0) ? b : a), null);
  if (r) {
    st.request = int(r.status) || 0;
    st.requestId = int(r.id);
    const by = r.requestedBy || {};
    st.requestedBy = by.displayName || by.plexUsername || null;
  }
  // How far the downloads have got (a season: its episodes' only).
  let size = 0;
  let left = 0;
  (info.downloadStatus || []).forEach(d => {
    if (season != null && d.episode && int(d.episode.seasonNumber) !== season) return;
    size += Number(d.size) || 0;
    left += Number(d.sizeLeft) || 0;
  });
  if (size > 0) st.progress = Math.max(0, Math.min(1, (size - left) / size));
  return st;
}

function titleOf(d, ref) {
  const info = d.mediaInfo;
  const date = d.releaseDate || d.firstAirDate || '';
  const t = {
    ref, name: d.title || d.name || '', year: int(date.slice(0, 4)), overview: d.overview || '',
    poster: image(d.posterPath, 'w500'), backdrop: image(d.backdropPath, 'w1280'),
    status: statusOf(info, null), seasons: [],
    tvdb: int((d.externalIds || {}).tvdbId), ratingKey: info && info.ratingKey,
    tagline: d.tagline || '', genres: (d.genres || []).map(g => g.name).filter(Boolean),
    runtime: int(d.runtime) || int((d.episodeRunTime || [])[0]), rating: Number(d.voteAverage) || null,
  };
  // Specials left out, as Seerr leaves them unless it's set to offer them.
  (d.seasons || []).forEach(s => {
    const n = int(s.seasonNumber);
    if (n > 0) t.seasons.push({ number: n, name: s.name || 'Season ' + n, status: statusOf(info, n) });
  });
  return t;
}

export async function title(ref) {
  return titleOf(await call('/' + ref.type + '/' + ref.tmdb), ref);
}

// Asks for a movie, or a show's seasons. Throws Seerr's own message (no
// permission, quota, already asked). Resolves to the new request's status
// (1 waiting for approval, 2 approved).
export async function requestTitle(t, seasons) {
  const body = { mediaType: t.ref.type, mediaId: t.ref.tmdb };
  if (t.ref.type === 'tv') {
    body.seasons = seasons || t.seasons.filter(s => requestable(s.status)).map(s => s.number);
    if (t.tvdb) body.tvdbId = t.tvdb;
  }
  if (muted()) { log('[muted] skipped Seerr request', JSON.stringify(body)); return 0; }
  const { status, json } = await rawSigned('/request', { method: 'POST', body });
  log('seerr: request', JSON.stringify(body), '→', status);
  // 202: Seerr took nothing (those seasons are there or asked for already).
  if (status !== 201 && status !== 200) {
    const m = message(json) || '';
    throw new SeerrError(/No seasons available|already exists/.test(m) ? 'Seerr already has a request for this. If it failed, choose Try again.'
      : m || 'Seerr didn\'t take the request (' + status + ').', status);
  }
  row.at = 0;
  refreshRow();
  return int(json && json.status) || 0;
}

// Sends a failed request on again (Seerr's Retry; admins and request managers).
export async function retry(id) {
  if (muted()) { log('[muted] skipped Seerr retry', id); return; }
  await call('/request/' + id + '/retry', { method: 'POST' });
  row.at = 0;
  refreshRow();
}

// A tile for a title from Seerr: OK opens its request page (item.seerr).
function tile(t, sub) {
  return {
    type: t.ref.type === 'movie' ? 'movie' : 'show', title: t.name, year: t.year, summary: t.overview,
    thumb: t.poster, art: t.backdrop, seerr: t.ref, remote: true, ratingKey: 'seerr:' + t.ref.type + ':' + t.ref.tmdb,
    sub: sub != null ? sub : [t.year, statusLabel(t.status)].filter(Boolean).join('  ·  '),
  };
}

// Movies and shows Seerr (TMDB) finds that aren't in the library yet (partly
// there counts: more seasons can be asked for).
export async function search(q) {
  // Seerr refuses ! ' ( ) * unencoded (encodeURIComponent leaves them).
  const enc = encodeURIComponent(q).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const page = await call('/search?query=' + enc + '&page=1').catch(() => null);
  return ((page && page.results) || [])
    .filter(r => (r.mediaType === 'movie' || r.mediaType === 'tv') && int(r.id))
    .map(r => titleOf(r, { type: r.mediaType, tmdb: int(r.id) }))
    .filter(t => t.status.media !== 5)
    .map(t => tile(t));
}

// --- Home's Requests row ------------------------------------------------------
// What's asked for and not here yet (everyone's, for those Seerr lets see
// them all), as the last fetch had it; fetched again when two minutes old.
const row = { items: [], at: 0, for: '', building: false };
const rowListeners = [];
export function onRowChange(fn) {
  rowListeners.push(fn);
  return () => { const i = rowListeners.indexOf(fn); if (i >= 0) rowListeners.splice(i, 1); };
}

export function homeRow() {
  if (!enabled() || !pref('seerrHomeRow')) return null;
  if (row.for !== base() + session.token || Date.now() - row.at > 120000) refreshRow();
  return row.items.length ? { hubIdentifier: ROW_ID, title: 'Requests', Metadata: row.items, size: row.items.length } : null;
}

export async function refreshRow() {
  if (!enabled() || row.building) return;
  row.building = true;
  const key = base() + session.token;
  try {
    const page = await call('/request?take=30&skip=0&filter=unavailable&sort=added');
    const out = [];
    const seen = {};
    for (const r of page.results || []) {
      const media = r.media || {};
      const tmdb = int(media.tmdbId);
      const type = media.mediaType || r.type;
      if (!tmdb || !type || seen[type + tmdb]) continue;
      seen[type + tmdb] = true;
      const t = await title({ type, tmdb }).catch(() => null);
      if (!t) continue;
      if (!t.status.request) t.status.request = int(r.status) || 0;
      const by = (r.requestedBy || {}).displayName;
      out.push(tile(t, [statusLabel(t.status) || 'Requested', by ? 'asked for by ' + by : ''].filter(Boolean).join('  ·  ')));
    }
    const sig = list => list.map(x => x.ratingKey + x.sub).join('|');
    const changed = sig(out) !== sig(row.items);
    row.items = out;
    if (changed) { state.version++; rowListeners.forEach(fn => fn()); }
    log('seerr: Requests row:', out.length);
  } catch (e) {
    warn('seerr: requests failed:', e.message);
  } finally {
    row.at = Date.now();
    row.for = key;
    row.building = false;
  }
}

// --- Sonarr: one episode --------------------------------------------------
// The address Seerr has is often a Docker one the TV can't reach: then its
// externalUrl, or Seerr's own address with "sonarr" for "seerr" (seerr.home
// → sonarr.home), or Settings → Library → Sonarr address.
const sonarr = { server: null, looked: '', problem: null };

async function sonarrRaw(srv, path, { method = 'GET', body, timeout = 12000 } = {}) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeout) : 0;
  try {
    const res = await fetch(srv.url + '/api/v3' + path, {
      method,
      headers: Object.assign({ 'X-Api-Key': srv.key, Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl ? ctrl.signal : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : {}; } catch (e) { json = null; }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

async function sonarrJson(srv, path, opts) {
  const { status, json } = await sonarrRaw(srv, path, opts);
  if (status < 200 || status >= 300) throw new SeerrError(message(json) || 'Sonarr answered ' + status + '.', status);
  return json || {};
}

async function findSonarr() {
  const key = base() + '|' + pref('sonarrUrl');
  if (sonarr.looked === key) return sonarr.server;
  sonarr.looked = key;
  sonarr.server = null;
  if (!enabled()) { sonarr.problem = 'No Seerr'; return null; }
  const list = await call('/settings/sonarr').catch(() => null);
  if (!Array.isArray(list)) { sonarr.problem = 'Only Seerr\'s admins'; return null; }
  const s = list.find(x => x.isDefault && !x.is4k) || list[0];
  if (!s || !s.apiKey) { sonarr.problem = 'Seerr has no Sonarr'; return null; }
  const tries = [];
  const own = String(pref('sonarrUrl') || '').trim();
  if (own) tries.push(own.indexOf('://') >= 0 ? own : 'http://' + own);
  if (s.externalUrl) tries.push(s.externalUrl);
  const m = /^(\w+:\/\/)([^/:]+)(.*)$/.exec(base() || '');
  if (m && /(over|jelly)?seerr/.test(m[2])) tries.push(m[1] + m[2].replace(/(over|jelly)?seerr/, 'sonarr'));
  if (s.hostname) tries.push((s.useSsl ? 'https://' : 'http://') + s.hostname + (s.port ? ':' + s.port : '') + (s.baseUrl || ''));
  for (const t of tries) {
    const srv = { url: t.replace(/\/+$/, ''), key: s.apiKey };
    const r = await sonarrRaw(srv, '/system/status', { timeout: 5000 }).catch(() => null);
    if (r && r.status === 200) {
      sonarr.server = srv;
      sonarr.problem = null;
      log('sonarr: at', srv.url);
      return srv;
    }
  }
  sonarr.problem = 'Can\'t reach it';
  warn('sonarr: none of', tries.join(', '), 'answered');
  return null;
}

// Settings: what "Just this episode" goes through.
export async function describeSonarr() {
  const s = await findSonarr();
  return s ? s.url : sonarr.problem || 'Not found';
}

export function resetSonarr() { sonarr.looked = ''; }

// The episode in Sonarr: { id, hasFile, monitored, progress }; null when
// Sonarr isn't there or hasn't the show (Seerr adds it with a season).
export async function sonarrEpisode(tvdb, season, number) {
  const s = await findSonarr();
  if (!s) return null;
  const series = (await sonarrJson(s, '/series?tvdbId=' + tvdb))[0];
  if (!series || !series.id) return null;
  const eps = await sonarrJson(s, '/episode?seriesId=' + series.id + '&seasonNumber=' + season);
  const e = (eps || []).find(x => x.episodeNumber === number);
  if (!e) return null;
  const ep = { id: e.id, hasFile: !!e.hasFile, monitored: !!e.monitored, progress: null };
  const q = await sonarrJson(s, '/queue?seriesId=' + series.id + '&pageSize=200').catch(() => null);
  const rec = q && (q.records || []).find(x => x.episodeId === e.id);
  if (rec) ep.progress = rec.size > 0 ? Math.max(0, Math.min(1, (rec.size - rec.sizeleft) / rec.size)) : 0;
  return ep;
}

// Wants the episode and searches for it now.
export async function requestEpisode(ep) {
  const s = await findSonarr();
  if (!s) throw new SeerrError('Sonarr isn\'t reachable.');
  if (muted()) { log('[muted] skipped Sonarr episode', ep.id); return; }
  await sonarrJson(s, '/episode/monitor', { method: 'PUT', body: { episodeIds: [ep.id], monitored: true } });
  await sonarrJson(s, '/command', { method: 'POST', body: { name: 'EpisodeSearch', episodeIds: [ep.id] } });
  log('sonarr: searching for episode', ep.id);
}

// Rotten Tomatoes (critics, audience) and IMDb from Seerr, with TMDB's own
// score, in Plex's Rating shape (util/format.js ratings()).
export async function ratingsOf(t) {
  const out = [];
  const path = t.ref.type === 'movie' ? '/movie/' + t.ref.tmdb + '/ratingscombined' : '/tv/' + t.ref.tmdb + '/ratings';
  const d = await call(path).catch(() => null);
  if (d) {
    const rt = t.ref.type === 'movie' ? d.rt : d;
    if (rt) {
      const c = int(rt.criticsScore);
      if (c > 0) out.push({ image: 'rottentomatoes://image.rating.' + (rt.criticsRating === 'Rotten' ? 'rotten' : 'ripe'), value: c / 10, type: 'critic' });
      const a = int(rt.audienceScore);
      if (a > 0) out.push({ image: 'rottentomatoes://image.rating.' + (rt.audienceRating === 'Spilled' ? 'spilled' : 'upright'), value: a / 10, type: 'audience' });
    }
    const imdb = d.imdb && Number(d.imdb.criticsScore);
    if (imdb > 0) out.push({ image: 'imdb://image.rating', value: imdb, type: 'audience' });
  }
  if (t.rating > 0) out.push({ image: 'themoviedb://image.rating', value: t.rating, type: 'audience' });
  return out;
}

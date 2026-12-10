// Rows J-FLIX makes for Home from the library and its watch history:
// Top 10 on your server this week (each person counted
// once a day, so one binge doesn't top it), Because you watched…, two mood
// rows that change from visit to visit, Waiting on Your Shelf, and Film
// series. Built in the background and kept four hours (across restarts
// too), so Home never waits for them. Settings → Home → J-FLIX rows turns
// them off; each can be moved or hidden like any other row.
import * as store from '../util/store.js';
import { pref } from '../util/prefs.js';
import { slimHub } from '../util/shelves.js';
import { log, error } from '../util/log.js';
import { session } from '../session.js';

export const SMART = { top: 'jflix.top10', because: 'jflix.because', series: 'jflix.series', mood: 'jflix.mood.' };
export const SMART_KINDS = { top: 'Top 10 this week', because: 'Because you watched', mood: 'Moods', series: 'Film series' };
export const isSmart = id => String(id).indexOf('jflix.') === 0;
function kindOf(id) {
  if (id === SMART.top) return 'top';
  if (id === SMART.because) return 'because';
  if (id === SMART.series) return 'series';
  if (String(id).indexOf(SMART.mood) === 0) return 'mood';
  return '';
}
export function smartRowEnabled(kind) {
  if (!pref('smartRows')) return false;
  const hidden = pref('smartRowsHidden') || [];
  return !hidden.includes(kind);
}
// Where they go on Home: these two after Continue Watching and the pinned
// rows, the rest at the end.
export const EARLY = [SMART.top, SMART.because];

const KEEP_MS = 4 * 3600 * 1000;
let building = false;

// The rows as last made (none the first time), making them again when old;
// onReady runs when new ones are ready.
export function smartRows(server, sections, onReady) {
  if (!pref('smartRows')) return [];
  const cached = store.get('smartRows', null);
  const mine = ours(cached, server) ? cached : null;
  if (!mine || Date.now() - mine.at > KEEP_MS) build(server, sections, onReady);
  return mine ? mine.hubs.filter(hb => smartRowEnabled(kindOf(hb.hubIdentifier))) : [];
}

// Every row this server could have, for Settings → Home → Rows.
export function smartRowList(server) {
  const cached = store.get('smartRows', null);
  return ours(cached, server)
    ? cached.hubs.filter(hb => smartRowEnabled(kindOf(hb.hubIdentifier))).map(hb => ({ hubIdentifier: hb.hubIdentifier, title: hb.title }))
    : [];
}

// Made for this server and this user (a kid's account mustn't get rows made
// from the admin's history).
const who = () => (session.user && session.user.uuid) || '';
const ours = (cached, server) => !!cached && cached.server === server.id && cached.user === who();

async function build(server, sections, onReady) {
  if (building) return;
  building = true;
  const user = who(); // a switch while building: the rows are the old user's, not kept
  try {
    const movies = sections.filter(s => s.type === 'movie');
    const turn = (store.get('smartTurn', Math.floor(Math.random() * 100)) + 1) % 1000;
    store.set('smartTurn', turn);
    const settle = p => p.catch(e => { error('jflix row failed', e); return null; });
    const [top, because, moods, series] = await Promise.all([
      settle(top10(server)), settle(becauseYouWatched(server, movies)), settle(moodRows(server, movies, turn)), settle(filmSeries(server, movies)),
    ]);
    const hubs = [top, because].concat(moods || [], [series]).filter(Boolean)
      .map(hb => slimHub(Object.assign({ type: 'mixed' }, hb)));
    if (user !== who()) return;
    store.set('smartRows', { server: server.id, user, at: Date.now(), hubs });
    log('home: J-FLIX rows ready: ' + hubs.map(hb => hb.title).join(', '));
    if (onReady) onReady();
  } finally {
    building = false;
  }
}

// --- Top 10 this week ----------------------------------------------------
// What everyone on the server watched most in the last seven days: a show
// counts once per person per day, however many episodes.
async function top10(server) {
  const mc = await server.get('/status/sessions/history/all', { sort: 'viewedAt:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 2000 });
  const since = Date.now() / 1000 - 7 * 86400;
  const counted = {};
  const score = {};
  const last = {};
  (mc.Metadata || []).forEach(h => {
    if (!(h.viewedAt >= since) || (h.type !== 'movie' && h.type !== 'episode')) return;
    // An episode counts for its show (history gives keys as paths).
    const raw = String((h.type === 'episode' ? h.grandparentRatingKey || h.grandparentKey : h.ratingKey || h.key) || '');
    const key = raw.split('/').pop();
    if (!/^\d+$/.test(key)) return;
    const once = key + '|' + h.accountID + '|' + Math.floor(h.viewedAt / 86400);
    if (!counted[once]) { counted[once] = true; score[key] = (score[key] || 0) + 1; }
    last[key] = Math.max(last[key] || 0, h.viewedAt);
  });
  const keys = Object.keys(score).sort((a, b) => score[b] - score[a] || last[b] - last[a]).slice(0, 10);
  if (keys.length < 3) return null;
  const items = (await server.get('/library/metadata/' + keys.join(','))).Metadata || [];
  const ordered = keys.map(k => items.find(m => String(m.ratingKey) === k)).filter(Boolean);
  return ordered.length >= 3 ? { hubIdentifier: SMART.top, title: 'Top 10 on your server this week', Metadata: ordered } : null;
}

// --- Because you watched -------------------------------------------------
// The film watched most recently, and what the server finds like it that
// hasn't been seen.
async function becauseYouWatched(server, movies) {
  let seen = null;
  for (const s of movies) {
    const recent = (await server.get('/library/sections/' + s.key + '/all', {
      type: 1, sort: 'lastViewedAt:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 5,
    })).Metadata || [];
    seen = recent.find(m => m.viewCount > 0);
    if (seen) break;
  }
  if (!seen) return null;
  const hubs = (await server.get('/library/metadata/' + seen.ratingKey + '/related')).Hub || [];
  const once = {};
  const items = [].concat.apply([], hubs.map(hb => hb.Metadata || []))
    .filter(m => m.type === 'movie' && !m.viewCount && !once[m.ratingKey] && (once[m.ratingKey] = true));
  return items.length >= 4 ? { hubIdentifier: SMART.because, title: 'Because you watched ' + seen.title, Metadata: items.slice(0, 24) } : null;
}

// --- Moods -----------------------------------------------------------------
// main: the genre the server filters by (any of these names, as Plex's
// agents give them); with: at least one of these too; without: none of these.
const MOODS = [
  { title: 'Feel-Good Comedies', main: ['comedy'], with: ['romance', 'family', 'music', 'animation'], without: ['horror', 'thriller', 'war', 'crime'] },
  { title: 'Dark Sci-Fi', main: ['science fiction', 'sci-fi'], with: ['thriller', 'horror', 'mystery'], without: ['comedy', 'family'] },
  { title: 'Mind-Bending Mysteries', main: ['mystery'], with: ['thriller', 'science fiction', 'sci-fi'], without: ['comedy', 'family'] },
  { title: 'Edge-of-Your-Seat Thrillers', main: ['thriller'], with: ['action', 'crime'], without: ['comedy'] },
  { title: 'Animated Adventures', main: ['animation'], with: ['adventure', 'family', 'fantasy'], without: [] },
  { title: 'Epic Adventures', main: ['adventure'], with: ['fantasy', 'action', 'history'], without: ['animation', 'comedy'] },
  { title: 'Heartfelt Dramas', main: ['drama'], with: ['romance', 'family'], without: ['horror', 'thriller', 'crime', 'war'] },
  { title: 'True Stories', main: ['documentary', 'history'], with: [], without: ['animation'] },
  { title: 'Late-Night Horror', main: ['horror'], with: [], without: ['comedy', 'family', 'animation'] },
];

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}

// Two moods this time (a different pair each time the rows are made), then
// films that have waited a long while unwatched.
async function moodRows(server, movies, turn) {
  if (!movies.length) return [];
  // Each library's genres, by name.
  const genres = {};
  for (const s of movies) {
    ((await server.get('/library/sections/' + s.key + '/genre')).Directory || []).forEach(g => {
      const id = String(g.key).split('=').pop();
      (genres[g.title.toLowerCase()] = genres[g.title.toLowerCase()] || []).push({ section: s.key, id });
    });
  }
  const out = [];
  for (let n = 0; n < MOODS.length && out.length < 2; n++) {
    const m = MOODS[(turn * 2 + n) % MOODS.length];
    let found = [];
    for (const name of m.main) {
      for (const g of genres[name] || []) {
        found = found.concat((await server.get('/library/sections/' + g.section + '/all', {
          type: 1, genre: g.id, sort: 'audienceRating:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 150,
        })).Metadata || []);
      }
    }
    const once = {};
    const fits = found.filter(it => {
      const tags = (it.Genre || []).map(x => x.tag.toLowerCase());
      if (once[it.ratingKey]) return false;
      once[it.ratingKey] = true;
      return (!m.with.length || m.with.some(x => tags.indexOf(x) >= 0)) && !m.without.some(x => tags.indexOf(x) >= 0);
    });
    // Unwatched first, the best rated of them, a little shuffled.
    const fresh = fits.filter(it => !it.viewCount);
    const pick = shuffled((fresh.length >= 8 ? fresh : fits).slice(0, 40)).slice(0, 20);
    if (pick.length >= 8) out.push({ hubIdentifier: SMART.mood + m.title.toLowerCase().replace(/ /g, '-'), title: m.title, Metadata: pick });
  }
  // Waiting on your shelf: in the library longest, never watched, well liked.
  let waiting = [];
  for (const s of movies) {
    waiting = waiting.concat(((await server.get('/library/sections/' + s.key + '/all', {
      type: 1, unwatched: 1, sort: 'addedAt:asc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 200,
    })).Metadata || []).filter(it => (it.audienceRating || it.rating || 0) >= 7));
  }
  if (waiting.length >= 8) out.push({ hubIdentifier: SMART.mood + 'waiting', title: 'Waiting on Your Shelf', Metadata: shuffled(waiting).slice(0, 20) });
  return out;
}

// --- Film series -------------------------------------------------------------
// The film series you have (the collections Plex makes from TMDb, "…
// Collection"). Play on one starts the saga (nav.js playSaga).
async function filmSeries(server, movies) {
  let all = [];
  for (const s of movies) {
    const cs = (await server.get('/library/sections/' + s.key + '/collections')).Metadata || [];
    all = all.concat(cs.filter(c => c.childCount >= 2 && /Collection$/.test(c.title || '')).map(c => Object.assign({ librarySectionID: s.key }, c)));
  }
  return all.length >= 3 ? { hubIdentifier: SMART.series, title: 'Film series', Metadata: shuffled(all) } : null;
}

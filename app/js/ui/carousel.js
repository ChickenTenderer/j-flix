// What Home's featured carousel shows (Settings → Home → Carousel shows).
// Mixed, Continue Watching and Recently added come from Home's own rows; the
// others ask the server, and keep their picks while the app runs (Home
// refreshes often, and a carousel that reshuffles under you isn't a carousel).
// Surprise me picks one of the others each time the app starts; Theme of the
// day picks a genre per day.
import { onUserChange, serverOf } from '../session.js';
import { error } from '../util/log.js';
import { pref } from '../util/prefs.js';
import * as store from '../util/store.js';

export const CAROUSEL_SOURCES = {
  mixed: 'Mixed', continue: 'Continue Watching', recent: 'Recently added',
  movies: 'Random movies', shows: 'Random shows', episodes: 'Random episodes',
  toprated: 'Top rated', theme: 'Theme of the day', surprise: 'Surprise me',
};
const SIZE = 6;
const THEME_POOL = 80; // titles looked at per library for the day's genre
const SURPRISES = ['continue', 'recent', 'movies', 'shows', 'episodes', 'toprated', 'theme'];
let surprise = SURPRISES[Math.floor(Math.random() * SURPRISES.length)]; // once per app start
const picked = new Map(); // source + server → Promise<{ items, label }>
onUserChange(() => picked.clear());

const isContinue = hb => /continue|ondeck/i.test(hb.hubIdentifier);
const keyOf = m => m.grandparentRatingKey || m.ratingKey;

// Settings → Home → Carousel: Minimum score (the audience's, out of 10) and
// Released within; titles marked Not interested (hold OK on a slide) stay out.
// Continue Watching is yours and isn't filtered. Episodes go by their own
// air date and have no score to go by.
export const MIN_SCORES = { 0: 'Any', 6: '6 and up', 7: '7 and up', 8: '8 and up' };
export const RELEASED = { '': 'Any time', '-90d': '3 months', '-180d': '6 months', '-1y': 'A year', '-2y': '2 years' };
const DAYS = { '-90d': 90, '-180d': 180, '-1y': 365, '-2y': 730 };
const HIDDEN = 'carouselHidden';
const MAX_HIDDEN = 500;
const hiddenKey = m => { const s = serverOf(m); return (s ? s.id : '') + '/' + keyOf(m); };
const hidden = () => new Set(store.get(HIDDEN, []));

export function notInterested(m) {
  const list = store.get(HIDDEN, []).filter(k => k !== hiddenKey(m));
  list.push(hiddenKey(m));
  store.set(HIDDEN, list.slice(-MAX_HIDDEN));
}
export const hiddenCount = () => store.get(HIDDEN, []).length;
export const clearHidden = () => store.set(HIDDEN, undefined);

// The filters as the server's query, for the picks it's asked for.
function serverQuery() {
  const q = { includeCollections: 0 };
  if (+pref('carouselMinScore')) q['audienceRating>>'] = String(pref('carouselMinScore'));
  if (DAYS[pref('carouselReleased')]) q['originallyAvailableAt>>'] = pref('carouselReleased');
  return q;
}
const filterSig = () => (+pref('carouselMinScore') || 0) + '|' + (pref('carouselReleased') || '');

const isMedia = m => !!m && (m.type === 'movie' || m.type === 'show' || m.type === 'episode' || m.type === 'season');

function passes(m, gone) {
  if (!isMedia(m)) return false;
  if (gone.has(hiddenKey(m))) return false;
  const min = +pref('carouselMinScore') || 0;
  if (min && m.type !== 'episode' && m.audienceRating != null && m.audienceRating < min) return false;
  const days = DAYS[pref('carouselReleased')];
  if (days) {
    const d = m.originallyAvailableAt ? Date.parse(m.originallyAvailableAt) : m.year ? Date.UTC(m.year, 11, 31) : NaN;
    if (!isNaN(d) && d < Date.now() - days * 86400000) return false;
  }
  return true;
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function unique(list) {
  const seen = new Set();
  return list.filter(m => !seen.has(keyOf(m)) && seen.add(keyOf(m)));
}

// From Home's rows, at once.
function fromHubs(source, hubs) {
  const out = [];
  const seen = new Set();
  const gone = hidden();
  const add = (m, mine) => {
    if (m.seerr || m.remote || m.missing) return; // not on the server (the Requests row): nothing to play
    if (!isMedia(m)) return;
    if (!mine && !passes(m, gone)) return;
    const k = keyOf(m);
    if (out.length < SIZE && !seen.has(k)) { seen.add(k); out.push(m); }
  };
  const cw = hubs.filter(isContinue);
  const rest = hubs.filter(hb => !isContinue(hb));
  if (source === 'continue') cw.forEach(hb => hb.Metadata.forEach(m => add(m, true)));
  else {
    // Mixed: up to three from Continue Watching first. Both: then the newest
    // from the other rows, taken in turn.
    if (source === 'mixed') cw.forEach(hb => hb.Metadata.slice(0, 3).forEach(m => add(m, true)));
    // Deeper into the rows when the filters leave few.
    const depth = Math.max(0, ...rest.map(hb => hb.Metadata.length));
    for (let i = 0; out.length < SIZE && i < depth; i++) rest.forEach(hb => { if (hb.Metadata[i]) add(hb.Metadata[i]); });
  }
  return out;
}

const TYPES = { movie: 1, show: 2, episode: 4 };

async function random(server, sections, kind, { sort = 'random', size = SIZE, query = null } = {}) {
  const want = kind === 'movie' ? 'movie' : 'show';
  const sq = serverQuery();
  const q = Object.assign({}, kind === 'episode' ? { includeCollections: 0, 'originallyAvailableAt>>': sq['originallyAvailableAt>>'] } : sq, query || {});
  const lists = await Promise.all(sections.filter(s => s.type === want).map(s =>
    server.items(s.key, 0, size + 4, { sort, type: TYPES[kind], unwatched: true, query: q, summary: true })
      .then(r => r.items.filter(isMedia), () => [])));
  return [].concat.apply([], lists);
}

// A title's genres come main one first. The theme goes by that one: a comedy
// with some crime in it isn't for a Crime night.
const isMainGenre = (m, name) => !!(m.Genre && m.Genre[0] && String(m.Genre[0].tag).toLowerCase() === name.toLowerCase());

async function genreTheme(server, sections) {
  // Genres by name across movie and show libraries.
  const byName = new Map();
  await Promise.all(sections.filter(s => s.type === 'movie' || s.type === 'show').map(async s => {
    try {
      const mc = await server.get('/library/sections/' + s.key + '/genre', { type: s.type === 'show' ? 2 : 1 }, { maxAge: 3600000 });
      (mc.Directory || []).forEach(d => {
        if (!byName.has(d.title)) byName.set(d.title, []);
        byName.get(d.title).push({ section: s, key: d.key });
      });
    } catch (e) { /* that library has no genres */ }
  }));
  const names = Array.from(byName.keys()).sort();
  if (!names.length) return { items: [], label: '' };
  const day = Math.floor(Date.now() / 86400000);
  // Today's genre, or the next ones if it's the main one of too few unwatched titles.
  for (let t = 0; t < Math.min(12, names.length); t++) {
    const name = names[(day * 7 + t) % names.length];
    const lists = await Promise.all(byName.get(name).map(g =>
      server.items(g.section.key, 0, THEME_POOL, { sort: 'random', type: g.section.type === 'show' ? 2 : 1, unwatched: true, query: Object.assign(serverQuery(), { genre: g.key }), summary: true })
        .then(r => r.items.filter(m => isMedia(m) && isMainGenre(m, name)), () => [])));
    const items = shuffle([].concat.apply([], lists)).slice(0, SIZE);
    if (items.length >= 3) return { items, label: name + ' night' };
  }
  return { items: [], label: '' };
}

async function fetchSource(source, server, sections) {
  switch (source) {
    case 'movies': return { items: shuffle(await random(server, sections, 'movie')).slice(0, SIZE) };
    case 'shows': return { items: shuffle(await random(server, sections, 'show')).slice(0, SIZE) };
    case 'episodes': return { items: unique(shuffle(await random(server, sections, 'episode', { size: SIZE * 2 }))).slice(0, SIZE) };
    case 'both': {
      const [m, s] = await Promise.all([random(server, sections, 'movie'), random(server, sections, 'show')]);
      const a = shuffle(m);
      const b = shuffle(s);
      const out = [];
      for (let i = 0; out.length < SIZE && (i < a.length || i < b.length); i++) {
        if (a[i]) out.push(a[i]);
        if (b[i] && out.length < SIZE) out.push(b[i]);
      }
      return { items: out };
    }
    case 'toprated': {
      // The best rated unwatched (audience score), a different few each start.
      const [m, s] = await Promise.all([
        random(server, sections, 'movie', { sort: 'audienceRating:desc', size: 30 }),
        random(server, sections, 'show', { sort: 'audienceRating:desc', size: 30 }),
      ]);
      return { items: shuffle(m.concat(s).filter(x => x.audienceRating >= 7)).slice(0, SIZE) };
    }
    case 'theme': return genreTheme(server, sections);
  }
  return { items: [] };
}

// Normalize the carouselSource pref (a single string or an array of source IDs)
// to a non-empty array of resolved source keys.
export function carouselSources(val) {
  const raw = Array.isArray(val) ? val : [val];
  const out = [];
  raw.forEach(s => {
    const ids = s === 'both' ? ['movies', 'shows'] : [s === 'surprise' ? surprise : s];
    ids.forEach(id => {
      if (CAROUSEL_SOURCES[id] && out.indexOf(id) === -1) out.push(id);
    });
  });
  return out.length ? out : ['mixed'];
}

// The source in use (Surprise me resolved for this run).
export function carouselSource(val) {
  return carouselSources(val)[0];
}

function mergeCarouselLists(lists) {
  const out = [];
  const seen = new Set();
  const maxLen = Math.max(0, ...lists.map(l => l.length));
  for (let i = 0; out.length < SIZE && i < maxLen; i++) {
    for (let j = 0; out.length < SIZE && j < lists.length; j++) {
      const m = lists[j][i];
      if (!m) continue;
      const k = keyOf(m);
      if (!seen.has(k)) { seen.add(k); out.push(m); }
    }
  }
  return out;
}

// { items, label } now when it can be had from the rows (or was fetched
// already); else null, and later() gets it when the server answers.
export function pickCarousel(prefVal, { hubs, sections, server }, later) {
  const sources = carouselSources(prefVal);
  const isSync = s => s === 'mixed' || s === 'continue' || s === 'recent';
  if (sources.length === 1 && isSync(sources[0])) {
    const items = fromHubs(sources[0], hubs);
    // Nothing to continue: the newest instead of an empty carousel.
    return { items: items.length ? items : fromHubs('recent', hubs), label: '' };
  }
  const gone = hidden();
  const kept = list => list.filter(m => isMedia(m) && !gone.has(hiddenKey(m)));
  const getAsync = s => {
    const key = s + '|' + server.id + '|' + filterSig();
    let p = picked.get(key);
    if (!p) {
      p = fetchSource(s, server, sections || []).then(r => {
        const out = { items: r.items, label: r.label || '' };
        p.done = out;
        return out;
      }, e => {
        error('carousel ' + s + ' failed', e);
        picked.delete(key);
        return { items: [], label: '' };
      });
      picked.set(key, p);
    }
    return p;
  };
  const combine = results => {
    const tagged = results.map(r => {
      const list = kept(r.items);
      return r.label ? list.map(m => Object.assign({}, m, { _carouselLabel: r.label })) : list;
    });
    const items = mergeCarouselLists(tagged);
    return items.length ? { items, label: '' } : { items: fromHubs('mixed', hubs), label: '' };
  };
  const ready = [];
  let pending = false;
  const promises = sources.map(s => {
    if (isSync(s)) {
      const r = { items: fromHubs(s, hubs), label: '' };
      ready.push(r);
      return Promise.resolve(r);
    }
    const p = getAsync(s);
    if (p.done) { ready.push(p.done); return Promise.resolve(p.done); }
    pending = true;
    return p;
  });
  if (!pending) return combine(ready);
  Promise.all(promises).then(res => later(combine(res)));
  return null;
}

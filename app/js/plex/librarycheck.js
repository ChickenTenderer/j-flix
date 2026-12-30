// The library check (Settings → Library → Library check): goes through every
// movie, show and artist in the chosen libraries of the primary server once, on request, and lists
// what's missing: a match, a poster, a background, a logo, a synopsis, and
// episodes that have aired. Kept until the app closes or it's run again.
import { session } from '../session.js';
import { missing, listed, forgetListed } from './discover.js';
import { clearLogo } from '../screens/home.js';
import { pref } from '../util/prefs.js';
import { warn } from '../util/log.js';

export const CHECKS = {
  match: 'No match', poster: 'No poster', art: 'No background', logo: 'No logo', summary: 'No synopsis',
};
const PAGE = 300;
const AT_ONCE = 4; // shows looked up on plex.tv side by side
export const TYPES = { movie: [1], show: [2], artist: [8, 9] };

const ART_KINDS = {
  poster: { list: 'posters', which: 'poster', bust: 'thumb' },
  art: { list: 'arts', which: 'art', bust: 'art' },
  logo: { list: 'clearLogos', which: 'clearLogo', bust: 'clearLogo' },
};

let run = 0;
let fixRun = 0;
// { running, text, failed, found: { match: [], …, episodes: [{ show, gaps }] }, fixes: { [kind]: { running, text } } }
let state = null;
export const checkState = () => state;
// The Settings page showing it, if any: called after each step.
let onChange = () => {};
export function watchCheck(fn) { onChange = fn; }

const NOT_MATCHED = /^(local|none):\/\/|agents\.(none|localmedia):/;

// Which of CHECKS a title fails. Albums have no background or logo, and most
// have no text; artists have no logo. isPersonal: a library of home videos,
// which are never matched.
export function problemsOf(m, isPersonal = false) {
  const out = [];
  const isVideo = m.type === 'movie' || m.type === 'show';
  if (!isPersonal && (!m.guid || NOT_MATCHED.test(m.guid))) out.push('match');
  if (!m.thumb) out.push('poster');
  if (m.type !== 'album' && !m.art) out.push('art');
  // Only when the server lists the title's pictures at all (older ones don't).
  if (isVideo && Array.isArray(m.Image) && !clearLogo(m)) out.push('logo');
  if (m.type !== 'album' && !m.summary) out.push('summary');
  return out;
}

async function eachPage(server, section, type, isStale, onItems) {
  for (let start = 0; ;) {
    const mc = await server.get('/library/sections/' + section.key + '/all', {
      type, 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': PAGE, excludeFields: 'tagline',
    });
    if (isStale()) return;
    const items = mc.Metadata || [];
    start += items.length;
    const total = mc.totalSize || start;
    onItems(items, start, total);
    if (!items.length || start >= total) return;
  }
}

// What a show lacks: [{ season, episode? }], a whole season as one entry.
async function gapsOf(server, show, seasons, specials) {
  const opts = { always: true, specials };
  const gaps = (await missing(show, seasons, opts)).map(s => ({ season: s }));
  const known = await listed(show);
  for (const s of seasons) {
    if (!(s.index > 0) && !specials) continue;
    const there = known.find(k => k.guid === s.guid || k.index === s.index);
    // As many here as plex.tv knows of: nothing to look up.
    if (!there || (there.leafCount && s.leafCount >= there.leafCount)) continue;
    const have = await server.children(s.ratingKey);
    (await missing(s, have, opts)).forEach(e => gaps.push({ season: s, episode: e }));
    forgetListed(s.guid);
    forgetListed(there.guid);
  }
  forgetListed(show.guid);
  return gaps.sort((a, b) => (a.season.index || 1e9) - (b.season.index || 1e9));
}

export function stopCheck() {
  run++;
  stopAutoFix();
  if (state && state.running) { state.running = false; state.text = 'Stopped'; }
}

export function stopAutoFix() {
  fixRun++;
  if (!state || !state.fixes) return;
  Object.keys(state.fixes).forEach(k => {
    if (state.fixes[k].running) { state.fixes[k].running = false; state.fixes[k].text = 'Stopped'; }
  });
}

// Automatically pull and set the first available poster, background, or logo
// Plex has for every title still in state.found[kind].
export async function autoFixArtwork(kind) {
  const cfg = ART_KINDS[kind];
  if (!cfg || !state || !state.found[kind] || !state.found[kind].length) return;
  const mine = ++fixRun;
  const isStale = () => mine !== fixRun || !state;
  const server = session.server;
  const list = state.found[kind].slice();
  const st = state;
  st.fixes = st.fixes || {};
  const fx = st.fixes[kind] = { running: true, text: 'Fixing 0 of ' + list.length + '…' };
  onChange();

  let next = 0;
  let done = 0;
  let fixed = 0;
  let none = 0;
  let failed = 0;
  const worker = async () => {
    while (!isStale() && next < list.length) {
      const item = list[next++];
      try {
        const all = await server.artwork(item.ratingKey, cfg.list);
        if (isStale()) return;
        const first = all[0];
        if (first) {
          server.bustArtwork(item.ratingKey, cfg.bust);
          await server.setArtwork(item.ratingKey, cfg.which, first);
          if (isStale()) return;
          fixed++;
          st.found[kind] = st.found[kind].filter(m => m.ratingKey !== item.ratingKey);
        } else {
          none++;
        }
      } catch (e) {
        failed++;
        warn('auto-fix ' + kind + ' failed', item.title, e.message);
      }
      done++;
      if (!isStale()) { fx.text = 'Fixing ' + done + ' of ' + list.length + '…'; onChange(); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, list.length) }, worker));
  if (isStale()) return;
  if (fixed) server.invalidate();
  fx.running = false;
  const parts = [];
  if (fixed) parts.push('Fixed ' + fixed);
  if (none) parts.push(none + ' none available');
  if (failed) parts.push(failed + ' failed');
  fx.text = parts.join(' · ') || 'Done';
  onChange();
}

export async function startCheck() {
  const mine = ++run;
  const isStale = () => mine !== run;
  const server = session.server;
  const specials = pref('checkSpecials');
  const found = { episodes: [] };
  Object.keys(CHECKS).forEach(k => { found[k] = []; });
  const st = state = { running: true, text: 'Starting…', failed: 0, found, fixes: {} };
  const say = text => { if (!isStale()) { st.text = text; onChange(); } };
  onChange();
  try {
    const sections = (await server.allSections()).filter(s => TYPES[s.type] && pref('checkSkip').indexOf(String(s.key)) === -1);
    const shows = [];
    for (const sec of sections) {
      const isPersonal = /\.none$/.test(sec.agent || '');
      for (const type of TYPES[sec.type]) {
        await eachPage(server, sec, type, isStale, (items, done, total) => {
          items.forEach(m => {
            problemsOf(m, isPersonal).forEach(k => found[k].push(m));
            if (m.type === 'show' && !isPersonal) shows.push(m);
          });
          say(sec.title + '  ' + done + ' of ' + total);
        });
        if (isStale()) return;
      }
    }
    // Every season in one go per library, rather than a request per show.
    const seasons = {};
    for (const sec of sections.filter(s => s.type === 'show')) {
      await eachPage(server, sec, 3, isStale, items => items.forEach(s => {
        (seasons[s.parentRatingKey] = seasons[s.parentRatingKey] || []).push(s);
      }));
      if (isStale()) return;
    }
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (!isStale() && next < shows.length) {
        const show = shows[next++];
        try {
          const gaps = await gapsOf(server, show, seasons[show.ratingKey] || [], specials);
          if (isStale()) return;
          if (gaps.length) found.episodes.push({ show, gaps });
        } catch (e) {
          st.failed++;
          warn('missing episodes check failed', show.title, e.message);
        }
        done++;
        say('Episodes  ' + done + ' of ' + shows.length + ' shows');
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (isStale()) return;
    found.episodes.sort((a, b) => (a.show.titleSort || a.show.title).localeCompare(b.show.titleSort || b.show.title));
    st.running = false;
    st.text = 'Done' + (st.failed ? '  ·  ' + st.failed + ' skipped' : '');
  } catch (e) {
    warn('library check failed', e.message);
    if (isStale()) return;
    st.running = false;
    st.text = 'Couldn\'t finish';
  }
  onChange();
}

// A title just changed from its list: out of the lists it no longer belongs in.
export async function recheck(item) {
  if (!state) return;
  const found = state.found;
  const now = await session.server.metadata(item.ratingKey);
  if (!now) return;
  const left = problemsOf(now);
  Object.keys(CHECKS).forEach(k => {
    if (left.indexOf(k) === -1) found[k] = found[k].filter(m => m.ratingKey !== item.ratingKey);
  });
}

// Home's Recently aired and Airing soon (Settings → Home → Airing rows).
// Recently aired: episodes of your shows from the last two weeks, newest
// first: the library's, and (greyed, "not in your library yet") those Plex's
// catalogue (Discover) lists that the library hasn't got. Airing soon: the
// next two weeks' episodes of shows with one out lately, from Discover.
// Premieres and season finales are named on them ("S2 premiere", "Finale"):
// a finale is the season's last episode as Discover lists it. Discover has
// air dates, not times, so days only. Made in the background and kept three
// hours (across restarts too), as J-FLIX's other rows.
import * as store from '../util/store.js';
import { pref } from '../util/prefs.js';
import { slimHub } from '../util/shelves.js';
import { log, error } from '../util/log.js';
import { session } from '../session.js';
import { request } from './client.js';

export const AIRING = { aired: 'jflix.aired', soon: 'jflix.soon' };
const DISCOVER = 'https://discover.provider.plex.tv';
const KEEP_MS = 3 * 3600 * 1000;
const BACK_DAYS = 14;     // Recently aired: this far back
const AHEAD_DAYS = 14;    // Airing soon: this far ahead
const ACTIVE_DAYS = 60;   // shows with an episode out this recently are looked up
const MAX_SHOWS = 30;
const DAY = 86400000;
let building = false;

const who = () => (session.user && session.user.uuid) || '';
const ours = (cached, server) => !!cached && cached.server === server.id && cached.user === who();

const enabled = id => (id === AIRING.aired && pref('airingAired')) || (id === AIRING.soon && pref('airingSoon'));

// The rows as last made, making them again when old; onReady when new ones are in.
export function airingRows(server, sections, onReady) {
  if (!pref('airingAired') && !pref('airingSoon')) return [];
  const cached = store.get('airingRows', null);
  const mine = ours(cached, server) ? cached : null;
  if (!mine || Date.now() - mine.at > KEEP_MS) build(server, sections, onReady);
  return mine ? mine.hubs.filter(hb => enabled(hb.hubIdentifier)) : [];
}

// Every row this server could have, for Settings → Home → Rows.
export function airingRowList(server) {
  const cached = store.get('airingRows', null);
  return ours(cached, server)
    ? cached.hubs.filter(hb => enabled(hb.hubIdentifier)).map(hb => ({ hubIdentifier: hb.hubIdentifier, title: hb.title }))
    : [];
}

// --- Dates -----------------------------------------------------------------

const two = n => (n < 10 ? '0' : '') + n;
const isoDay = t => { const d = new Date(t); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); };
// Local midnight of a YYYY-MM-DD.
const dayStart = s => { const p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Today", "Tomorrow", "Fri", "12 Dec" / "Yesterday", "Mon".
function dayText(date) {
  const today = dayStart(isoDay(Date.now()));
  const t = dayStart(date);
  const n = Math.round((t - today) / DAY);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  const d = new Date(t);
  if (Math.abs(n) < 7) return DAYS[d.getDay()];
  return d.getDate() + ' ' + MONTHS[d.getMonth()];
}

// The tile's corner (ui/tile.js): when, then a premiere or finale; worked
// out as it's drawn, so "Tomorrow" made yesterday says Today.
export function airLabel(m) {
  if (!m || !m.airDate) return '';
  const when = dayText(m.airDate);
  return m.airBadge ? when + ' · ' + m.airBadge : when;
}

function badge(ep, last) {
  if (ep.index === 1) return ep.parentIndex === 1 ? 'Series premiere' : 'S' + ep.parentIndex + ' premiere';
  if (last && ep.index === last && ep.index > 1) return 'Finale';
  return '';
}

// --- Building ----------------------------------------------------------------

const plexId = guid => { const m = /^plex:\/\/[a-z]+\/([0-9a-f]{24})$/.exec(guid || ''); return m ? m[1] : null; };
function children(guid) {
  const id = plexId(guid);
  if (!id) return Promise.resolve([]);
  return request(DISCOVER + '/library/metadata/' + id + '/children', {
    token: session.token, params: { 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 300 },
  }).then(json => (json.MediaContainer || {}).Metadata || [], () => []);
}

async function build(server, sections, onReady) {
  if (building) return;
  building = true;
  const user = who();
  try {
    const shows = sections.filter(s => s.type === 'show');
    const now = Date.now();
    const today = isoDay(now);
    const since = isoDay(now - BACK_DAYS * DAY);
    const until = isoDay(now + AHEAD_DAYS * DAY);
    // The library's episodes from the last while (some come dated ahead).
    let recent = [];
    for (const s of shows) {
      recent = recent.concat((await server.get('/library/sections/' + s.key + '/all', {
        type: 4, 'originallyAvailableAt>>': '-' + ACTIVE_DAYS + 'd', sort: 'originallyAvailableAt:desc',
        'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 300,
      })).Metadata || []);
    }
    // The shows they're from, the most recently aired first.
    const byShow = new Map();
    recent.forEach(e => { if (e.grandparentRatingKey && !byShow.has(e.grandparentRatingKey)) byShow.set(e.grandparentRatingKey, e); });
    const active = Array.from(byShow.values()).slice(0, MAX_SHOWS);

    const aired = recent.filter(e => e.originallyAvailableAt >= since && e.originallyAvailableAt <= today)
      .map(e => Object.assign({}, e, { airDate: e.originallyAvailableAt }));
    const soon = [];
    // Each show: its latest seasons in Discover, for what's to come, what
    // aired that the library hasn't, and where a season ends.
    for (const e of active) {
      try {
        if (!e.grandparentGuid) continue;
        const seasons = (await children(e.grandparentGuid)).filter(s => s.index > 0).sort((a, b) => a.index - b.index);
        const latest = seasons.slice(-2);
        if (!latest.length) continue;
        const have = await server.children(e.grandparentRatingKey).catch(() => []);
        for (const season of latest) {
          const eps = (await children(season.guid)).filter(x => x.type === 'episode' && x.originallyAvailableAt);
          if (!eps.length) continue;
          const last = Math.max.apply(null, eps.map(x => x.index || 0));
          const libSeason = have.find(s => s.index === season.index);
          const libEps = libSeason ? await server.children(libSeason.ratingKey).catch(() => []) : [];
          // The library's own, badged.
          aired.forEach(a => {
            if (a.grandparentRatingKey === e.grandparentRatingKey && a.parentIndex === season.index) a.airBadge = badge(a, last);
          });
          eps.forEach(x => {
            const d = x.originallyAvailableAt;
            const mine = libEps.find(l => l.index === x.index || (l.guid && l.guid === x.guid));
            const inWindow = (d >= since && d <= today) || (d > today && d <= until);
            if (!inWindow) return;
            if (mine && d <= today) return; // in Recently aired already
            const ep = mine ? Object.assign({}, mine, { airDate: d, airBadge: badge(x, last) }) : {
              missing: true, upcoming: d > today, ratingKey: 'airing:' + x.ratingKey, guid: x.guid, type: 'episode',
              title: x.title, summary: x.summary, index: x.index, parentIndex: season.index, duration: x.duration,
              originallyAvailableAt: d, airDate: d, airBadge: badge(x, last), thumb: x.thumb,
              grandparentTitle: e.grandparentTitle, grandparentRatingKey: e.grandparentRatingKey, grandparentGuid: e.grandparentGuid,
              grandparentArt: e.grandparentArt, grandparentThumb: e.grandparentThumb, grandparentTheme: e.grandparentTheme,
              parentRatingKey: libSeason ? libSeason.ratingKey : null, parentGuid: libSeason ? libSeason.guid : season.guid,
              missingSeason: libSeason ? undefined : {
                missing: true, type: 'season', ratingKey: 'airing:' + season.ratingKey, guid: season.guid, index: season.index,
                title: season.title, parentTitle: e.grandparentTitle, parentGuid: e.grandparentGuid, parentRatingKey: e.grandparentRatingKey,
                parentArt: e.grandparentArt, parentThumb: e.grandparentThumb, parentTheme: e.grandparentTheme,
              },
            };
            (d > today ? soon : aired).push(ep);
          });
        }
      } catch (err) {
        error('airing: ' + e.grandparentTitle + ' failed', err);
      }
    }
    // One per show in Airing soon (its next), newest first in Recently aired.
    aired.sort((a, b) => (b.airDate > a.airDate ? 1 : b.airDate < a.airDate ? -1 : 0));
    soon.sort((a, b) => (a.airDate > b.airDate ? 1 : a.airDate < b.airDate ? -1 : (a.index || 0) - (b.index || 0)));
    const first = new Set();
    const next = soon.filter(x => !first.has(x.grandparentRatingKey) && first.add(x.grandparentRatingKey));
    const hubs = [];
    if (aired.length) hubs.push({ hubIdentifier: AIRING.aired, title: 'Recently aired', Metadata: aired.slice(0, 30) });
    if (next.length) hubs.push({ hubIdentifier: AIRING.soon, title: 'Airing soon', Metadata: next.slice(0, 30) });
    if (user !== who()) return;
    store.set('airingRows', { server: server.id, user, at: Date.now(), hubs: hubs.map(hb => slimHub(Object.assign({ type: 'episode' }, hb))) });
    log('home: airing rows: ' + hubs.map(hb => hb.title + ' ' + hb.Metadata.length).join(', '));
    if (onReady) onReady();
  } catch (e) {
    error('airing rows failed', e);
  } finally {
    building = false;
  }
}

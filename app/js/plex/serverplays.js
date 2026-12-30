// Who watched what on your own server: its watch history, and what's playing
// now. Only the server's owner may read these, and everyone who plays from it
// is in them, whatever they've set on plex.tv; on someone else's server they
// come back empty and the activity feed (discover.js) is all there is.
import { session, onUserChange } from '../session.js';
import { knownUsers, cachedKnownUsers } from './auth.js';
import { cachedHomeUsers, homeToken } from '../homeUsers.js';

const RECENT = 1000;            // history entries read for the latest plays
const SAME_PLAY = 12 * 3600000; // the feed and the server date one play a little apart

const keyOf = v => String(v || '').split('/').pop();
const low = s => String(s || '').toLowerCase();
const peopleOf = new Map(); // server id → Promise<{ account id: { name, avatar, names } }>
onUserChange(() => peopleOf.clear());

// The server's accounts with the names and pictures plex.tv has for them.
// names: all of theirs, lower case, to know them again in the activity feed.
function people(server) {
  if (!peopleOf.has(server.id)) {
    peopleOf.set(server.id, Promise.all([
      server.get('/accounts'),
      cachedKnownUsers().length ? cachedKnownUsers() : knownUsers(homeToken()).catch(() => []),
    ]).then(([mc, known]) => {
      const users = known.concat(cachedHomeUsers());
      const out = {};
      (mc.Account || []).filter(a => a.name).forEach(a => {
        const u = users.find(x => (x.id && String(x.id) === String(a.id)) || [x.username, x.title, x.friendlyName, x.email].some(n => n && low(n) === low(a.name)));
        out[a.id] = {
          name: (u && (u.friendlyName || u.title || u.username)) || a.name,
          avatar: a.thumb || (u && u.thumb) || '',
          names: [a.name].concat(u ? [u.username, u.title, u.friendlyName] : []).filter(Boolean).map(low),
        };
      });
      return out;
    }).catch(e => { peopleOf.delete(server.id); throw e; }));
  }
  return peopleOf.get(server.id);
}

const history = (server, params, size) => server.get('/status/sessions/history/all', Object.assign({
  sort: 'viewedAt:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': size,
}, params)).then(mc => mc.Metadata || []);
const playing = server => server.get('/status/sessions').then(mc => mc.Metadata || [], () => []);

const titleKey = p => (p.type === 'episode' ? keyOf(p.grandparentRatingKey || p.grandparentKey) : keyOf(p.ratingKey || p.key));
const isVideo = p => p.type === 'movie' || p.type === 'episode';

function entry(p, who, now) {
  return {
    name: who.name, avatar: who.avatar, names: who.names, watched: true, now,
    date: new Date(now ? Date.now() : p.viewedAt * 1000).toISOString(),
    episode: p.type === 'episode' && p.index ? 'S' + (p.parentIndex || 0) + ' · E' + p.index : '',
    key: titleKey(p),
  };
}

// Playing now first, then what's been watched, newest first.
function entries(live, past, who) {
  const known = (p, id, now) => (who[id] ? entry(p, who[id], now) : null);
  return live.filter(isVideo).map(p => known(p, (p.User || {}).id, true))
    .concat(past.filter(isVideo).map(p => known(p, p.accountID, false))).filter(Boolean);
}

// One film's or show's plays, in the activity feed's shape.
export async function titlePlays(server, item) {
  const key = String(item.ratingKey);
  const mine = p => titleKey(p) === key;
  try {
    const [who, live, own] = await Promise.all([people(server), playing(server), history(server, { metadataItemID: key }, 200)]);
    let past = own.filter(mine);
    // A server may only answer that for an episode itself: a show's plays are
    // then picked out of its library's latest.
    if (!past.length && item.type === 'show') past = (await history(server, item.librarySectionID ? { librarySectionID: item.librarySectionID } : {}, RECENT)).filter(mine);
    return entries(live.filter(mine), past, who);
  } catch (e) { return []; } // not your server
}

// The latest plays by anyone but you, each person's newest per title, with
// the library's own item for each: [{ name, date, episode, now, item }].
export async function recentPlays(server, n = 40) {
  try {
    const [who, live, past] = await Promise.all([people(server), playing(server), history(server, {}, RECENT)]);
    const u = session.user || {};
    const seen = {};
    const list = entries(live, past, who).filter(e => {
      const k = e.names[0] + '|' + e.key;
      return e.key && !e.names.some(x => x === low(u.username) || x === low(u.title)) && !seen[k] && (seen[k] = true);
    }).slice(0, n);
    const keys = Array.from(new Set(list.map(e => e.key)));
    if (!keys.length) return [];
    const byKey = {};
    ((await server.get('/library/metadata/' + keys.join(','))).Metadata || []).forEach(m => { byKey[m.ratingKey] = m; });
    return list.filter(e => byKey[e.key]).map(e => Object.assign(e, { item: byKey[e.key] }));
  } catch (e) { return []; }
}

// The server's plays and the feed's together, newest first. A play in both is
// kept once, and a person goes by the feed's name and picture in both.
export function withFeed(plays, feed) {
  const sameTitle = (p, a) => !p.item || !a.item || p.item.guid === a.item.guid;
  plays.forEach(p => {
    const a = feed.find(x => p.names.includes(low(x.name)));
    if (a) { p.name = a.name; p.avatar = a.avatar || p.avatar; }
  });
  const extra = feed.filter(a => !a.watched || !plays.some(p => p.name === a.name && sameTitle(p, a)
    && (p.item || (p.episode === a.episode && Math.abs(Date.parse(p.date) - Date.parse(a.date)) < SAME_PLAY))));
  return plays.concat(extra).sort((a, b) => (b.now ? 1 : 0) - (a.now ? 1 : 0) || Date.parse(b.date) - Date.parse(a.date));
}

// Where selecting things goes. Kept in one place so screens don't import each other.
import * as router from './router.js';
import { DetailScreen } from './screens/detail.js';
import { MusicScreen } from './screens/music.js';
import { MusicPlayerScreen } from './screens/musicplayer.js';
import { GenresScreen } from './screens/genres.js';
import { LibraryScreen } from './screens/library.js';
import { PlayerScreen } from './screens/player.js';
import { SearchScreen } from './screens/search.js';
import { SettingsScreen } from './screens/settings.js';
import { PersonScreen } from './screens/person.js';
import { RowsScreen } from './screens/rows.js';
import { HubScreen } from './screens/hub.js';
import { mergedLibrary, sectionLabel, setWatchedEverywhere, PEOPLE } from './plex/shared.js';
import { logLibraryWatched, unwatchLibrary } from './ui/watchlog.js';
import { recentPlays, withFeed } from './plex/serverplays.js';
import { InsightsScreen } from './screens/insights.js';
import { DiaryScreen } from './screens/diary.js';
import { ArtworkScreen } from './screens/artwork.js';
import { isAdmin } from './homeUsers.js';
import { session, onUserChange, serverOf, isShared } from './session.js';
import { error, log } from './util/log.js';
import { clock, episodeLabel, duration } from './util/format.js';
import { episodeTitle, ago } from './ui/tile.js';
import { showMenu, relabel } from './ui/menu.js';
import { needsParentalCode, verifyParental, normalizeRating } from './ui/parental.js';
import { showKey, ownSkip, stepSkip, SKIP_TYPES, SKIP_LABELS } from './player/showskip.js';
import { pref, setPref, shuffleShows, hidesWatched, isWatched } from './util/prefs.js';
import * as icons from './ui/icons.js';
import { showFileInfo } from './ui/fileinfo.js';
import { showRating, starIcons } from './ui/rating.js';
import { showFixMatch } from './ui/fixmatch.js';
import { discoverId, clipParentId, clipTitleId, clipShowTitle, isSeasonName, metadata as discoverMetadata, onWatchlist, setWatchlisted, isWatchlistedCached, watchlist, watchlistActivity, watchActivity, exploreHubs, browseDiscover, browseDiscoverPage, trailerStream, listed as discoverSeasons, rateDiscover, discoverRatings } from './plex/discover.js';
import { shelfFor, pinShelf, unpinShelf, forgetShelf, setShelfOnHome, renameShelf, inBar, onHome } from './util/shelves.js';
import { showPrompt } from './ui/menu.js';
import { editSmartCollection } from './ui/smartedit.js';
import { enabled as seerrEnabled } from './plex/seerr.js';
import { openRequest } from './ui/request.js';
import { RequestTitleScreen } from './screens/requesttitle.js';
import { findRecaps, hasKey, captionsFor } from './plex/recap.js';
import { playYouTube } from './ui/youtube.js';

const SHUFFLE_SIZE = 40;

// Removed from Continue Watching this session. Plex's hubs keep listing an
// item for a little while after the removal, so Home hides these itself
// until the server catches up.
export const removedFromContinueWatching = new Set();

export function openItem(item) {
  if (item.seerr) { openRequestTitle(item); return; } // from Seerr (Requests row, Search): its page, with Request
  if (item.type === 'clip' || item.type === 'track') { playItem(item); return; }
  if (item.type === 'artist' || item.type === 'album') { router.push(MusicScreen(item)); return; }
  if (item.type === 'collection') { openCollection(item); return; }
  if (item.type === 'playlist') { openPlaylist(item); return; }
  router.push(DetailScreen(item));
}

export async function playItem(item, opts) {
  if (item.missing || item.seerr) { openItem(item); return; } // not in the library: its page, nothing to play
  if (item.type === 'collection') { playSaga(item); return; }
  if (item.type === 'track') { router.push(MusicPlayerScreen(item, opts || {})); return; }
  if (item.type === 'artist' || item.type === 'album') { playMusic(item); return; }
  if (item.type === 'show' || item.type === 'season') {
    // Play on a show means "the next episode"; the detail screen resolves it.
    router.push(DetailScreen(item, { autoplay: true }));
    return;
  }
  if (needsParentalCode(item)) {
    const ok = await verifyParental({
      title: 'Enter code to watch',
      subtitle: (item.title || 'This title') + ' (' + normalizeRating(item.contentRating || item.parentContentRating || '') + ')',
    });
    if (!ok) return;
  }
  router.push(PlayerScreen(item, opts || {}));
}

// An artist's or album's tracks, in order or shuffled, played back to back.
export async function playMusic(item, { random = false } = {}) {
  const server = serverOf(item);
  let tracks = [];
  try {
    tracks = item.type === 'album' ? await server.children(item.ratingKey) : await server.allLeaves(item.ratingKey);
  } catch (e) {
    error('tracks failed', e);
    return;
  }
  tracks = tracks.filter(t => t.type === 'track');
  if (random) tracks = shuffled(tracks);
  if (tracks.length) playItem(tracks[0], { queue: tracks.slice(1) });
}

// Settings → Title pages → Recaps: a season's menu has the season before as a
// YouTube recap video ("<show> season N recap"); a show's menu picks any season.
export function recapBefore(season) {
  return recapSeason(season.parentTitle || '', season.index - 1);
}

// Up to three recap videos of season n to pick from.
export async function recapSeason(show, n) {
  if (!hasKey()) { askYouTubeKey(() => recapSeason(show, n)); return; }
  const title = 'Recap of season ' + n;
  let list;
  try {
    list = await findRecaps(show, n);
  } catch (e) {
    error('YouTube search failed', e);
    const bad = e.status === 400 || e.status === 403;
    showMenu({ title, subtitle: bad ? 'YouTube said: ' + e.message : 'YouTube couldn’t be reached.', items: [
      bad ? { icon: icons.gear, label: 'Change the YouTube key…', run: () => askYouTubeKey(() => recapSeason(show, n)) } : { icon: icons.restart, label: 'Try again', run: () => recapSeason(show, n) },
    ] });
    return;
  }
  if (!list.length) {
    showMenu({ title, subtitle: show + '  ·  no recap found on YouTube', items: [{ icon: icons.close, label: 'OK', run: () => {} }] });
    return;
  }
  const mins = s => (s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : '');
  // Channel and length only: YouTube titles are too long for a menu row. CC:
  // written captions (YouTube's automatic ones don't count).
  const play = async v => playYouTube(v.id, v.title, { cc: pref('recapSubs') ? await captionsFor(v.id) : '' });
  showMenu({ title, subtitle: show + '  ·  from YouTube', items: list.map(v => ({
    icon: icons.play, label: [v.official ? 'Official' : '', v.channel, mins(v.seconds), v.captions ? 'CC' : ''].filter(Boolean).join('  ·  '),
    run: () => play(v),
  })) });
}

// A show's Recap…: every aired season, the library's and those it hasn't
// (from Discover, as missing seasons are), to pick one to recap. Focus starts
// on the season before the first one not yet watched.
export async function recapPicker(show) {
  const [have, all] = await Promise.all([
    serverOf(show).children(show.ratingKey).catch(() => []),
    discoverSeasons(show).catch(() => []),
  ]);
  const year = new Date().getFullYear();
  const byNumber = {};
  have.forEach(s => { if (s.index > 0) byNumber[s.index] = s; });
  all.forEach(s => { if (s.type === 'season' && s.index > 0 && !byNumber[s.index] && (s.year || 9999) <= year && s.leafCount !== 0) byNumber[s.index] = s; });
  const seasons = Object.keys(byNumber).map(Number).sort((a, b) => a - b).map(i => byNumber[i]);
  const yearOf = {}; // the library's seasons have no year; Discover's do
  all.forEach(s => { if (s.type === 'season' && s.year) yearOf[s.index] = s.year; });
  if (!seasons.length) {
    showMenu({ title: 'Recap', subtitle: show.title + '  ·  no seasons found', items: [{ icon: icons.close, label: 'OK', run: () => {} }] });
    return;
  }
  const next = have.filter(s => s.index > 0 && s.leafCount && (s.viewedLeafCount || 0) < s.leafCount).sort((a, b) => a.index - b.index)[0];
  const at = next ? seasons.findIndex(s => s.index === next.index) - 1 : seasons.length - 1;
  showMenu({
    title: 'Recap of season…', subtitle: show.title, focus: Math.max(0, at),
    items: seasons.map(s => {
      const y = yearOf[s.index] || s.year;
      return { icon: icons.playRect, label: 'Season ' + s.index + (y ? '  ·  ' + y : ''), run: () => recapSeason(show.title, s.index) };
    }),
  });
}

export async function askYouTubeKey(then) {
  const key = await showPrompt({ title: 'YouTube API key (Google Cloud → YouTube Data API v3 → Credentials)', value: pref('youtubeKey') || '' });
  if (key == null) return;
  setPref('youtubeKey', key.trim());
  if (key.trim() && then) then();
}

// OK on an episode tile (Settings → Home → Episode action): play it, or open
// its page. Used by Home, the show page's episode row and season grids.
export function selectEpisode(ep) {
  if (pref('episodeAction') === 'play' && !ep.missing) playItem(ep, { offset: ep.viewOffset || 0 });
  else openItem(ep);
}

// A library opens on its tab from Settings → Library → Opens on
// (Recommended by default), as Plex's apps.
export function openLibrary(section) {
  if (section.type === 'artist') {
    router.push(libraryTab(section, 'recommended'));
    return;
  }
  if (section.type !== 'movie' && section.type !== 'show') {
    router.push(LibraryScreen(section, { tabs: false }));
    return;
  }
  const tab = pref(section.type === 'show' ? 'libraryTabShows' : 'libraryTabMovies');
  router.push(libraryTab(section, tab));
}

// One of a library's tabs (ui/libtabs.js), as a screen.
export function libraryTab(section, tab) {
  if (tab === 'recommended') return recommendedScreen(section);
  if (tab === 'playlists') return musicPlaylistsScreen(section);
  if (tab === 'collections') return LibraryScreen(section, { collections: true, tabs: true });
  if (tab === 'genres') return GenresScreen(section, { tabs: true, onPick: filter => router.replace(LibraryScreen(section, { filter, tabs: true })) });
  return LibraryScreen(section, { tabs: true });
}

function musicPlaylistsScreen(section) {
  return HubScreen({ title: sectionLabel(section) + ' · Playlists', key: '/playlists?playlistType=audio', $srv: section.$srv }, {
    select: openPlaylist,
    play: pl => playPlaylist(pl),
    menu: (pl, reload, anchor) => shelfMenu(pl, { onChange: reload, anchor, beside: !!anchor }),
    tabs: section,
    tab: 'playlists',
    square: true,
  });
}

// Movies or TV Shows from every server at once (top bar → All movies): one
// grid, each title once, by title or newest first.
export function openMergedLibrary(title, sections) {
  let sort = 'title';
  router.push(HubScreen({ title, loadAll: () => mergedLibrary(sections, sort) }, {
    select: item => openItem(item),
    menu: (item, reload) => itemMenu(item, { onChange: reload }),
    play: item => playItem(item),
    tools: [{
      icon: icons.sort,
      label: () => (sort === 'title' ? 'By title' : 'Recently added'),
      run: ({ reload, refresh }) => { sort = sort === 'title' ? 'added' : 'title'; refresh(); reload(); },
    }],
  }));
}

// A row's View all: the whole hub as a grid.
export function openHub(hub, actions) {
  const isMusic = hub && (/^(artist|album|track)$/.test(hub.type || '')
    || (hub.Metadata && hub.Metadata.length && hub.Metadata.every(m => m && /^(artist|album|track)$/.test(m.type || ''))));
  router.push(HubScreen(hub, Object.assign({ square: !!isMusic }, actions)));
}

// A library's own hubs (what the official app calls Recommended).
function recommendedScreen(section) {
  const server = serverOf(section);
  const screen = RowsScreen(sectionLabel(section) + ' · Recommended', async () => {
    const hubs = await server.sectionHubs(section.key);
    // Settings → Hide watched → Everywhere: left out here too (not Continue Watching).
    const hide = hidesWatched();
    return hubs.map(hb => {
      const resumable = /continue|ondeck/i.test(hb.hubIdentifier);
      return { title: hb.title, continueWatching: resumable, items: hide && !resumable ? hb.Metadata.filter(m => !isWatched(m)) : hb.Metadata };
    });
  }, { tabs: section, tab: 'recommended', hero: true, square: section.type === 'artist', cache: server ? 'libRows:' + server.id + ':' + section.key : '' });
  if (isShared(section)) screen.el.classList.add('shared-lib'); // every title is theirs: no owner on each tile
  return screen;
}

// The plex.tv Watchlist, split into what this server has and what it hasn't,
// plus what your friends watched and recent Watchlist additions.
const wireframe = (n = 8) => Array.from({ length: n }, () => ({ placeholder: true }));

export function openWatchlist() {
  router.push(RowsScreen('Watchlist', async emit => {
    const server = session.server;
    const u = session.user;
    const isMe = name => !!(u && (name === u.title || name === u.username));
    const removeMenu = (it, anchor) => {
      const id = discoverId(it);
      showMenu({ title: it.title, subtitle: 'Not in your library', items: requestRows(it).concat([
        { icon: icons.bookmarkFilled, label: 'Remove from Watchlist', run: () => setWatchlisted(id, false).then(openWatchlistAgain, e => error('watchlist remove failed', e)) },
      ]), anchor, beside: !!anchor });
    };
    // Wireframe first (titles and spacing), then posters fill in as each part arrives.
    const mine = [];
    const missing = [];
    let activity = [];
    let actsDone = false;
    let watched = [];
    let watchedDone = false;
    const remoteOf = (w, sub) => ({ type: w.type, title: w.title, year: w.year, thumb: w.thumb, guid: w.guid, ratingKey: 'discover:' + w.ratingKey, sub, remote: true });
    const compose = (final = false) => [
      { title: 'In your library', items: mine.length ? mine.slice() : (final ? [] : wireframe()) },
      { title: 'Not in your library', items: missing.length ? missing.slice() : (final ? [] : wireframe()), onSelect: openRequestTitle, onMenu: removeMenu },
      { title: 'Watched by friends', items: watched.length ? watched : (final || watchedDone ? [] : wireframe()), onSelect: it => (it.remote ? openRemote(it) : openItem(it)), onMenu: (it, anchor) => (it.remote ? menuRemote(it, null, anchor) : itemMenu(it, { anchor, beside: !!anchor })), onPlay: it => (it.remote ? playRemote(it) : playItem(it)) },
      { title: 'Added to Watchlists', items: activity.length ? activity : (final || actsDone ? [] : wireframe()), onSelect: openRemote, onMenu: (it, anchor) => menuRemote(it, null, anchor), onPlay: playRemote },
    ];
    const paint = () => emit(compose());
    paint();
    const tileOf = kind => (a, i) => ({
      type: a.item.type, title: a.item.title, year: a.item.year, thumb: a.item.thumb, guid: a.item.guid,
      ratingKey: kind + ':' + a.item.id + ':' + i,
      sub: [isMe(a.name) ? 'You' : a.name, a.episode, ago(a.date)].filter(Boolean).join('  ·  '),
      remote: true,
    });
    const actsP = Promise.all([
      watchlistActivity(40).catch(() => []).then(acts => { activity = acts.map(tileOf('activity')); actsDone = true; paint(); }),
      // Your own server's history has everyone who plays from it; the feed
      // adds what friends watched elsewhere.
      Promise.all([watchActivity(100).catch(() => []), recentPlays(server)]).then(([acts, plays]) => {
        watched = withFeed(plays, acts.filter(a => !isMe(a.name)).map(a => Object.assign({ watched: true }, a))).slice(0, 40)
          .map((a, i) => (a.key ? Object.assign({}, a.item, { sub: [a.name, a.episode, a.now ? 'watching now' : ago(a.date)].filter(Boolean).join('  ·  ') }) : tileOf('watched')(a, i)));
        watchedDone = true;
        paint();
      }),
    ]);
    const list = (await watchlist(0, 100)).items; // plex.tv caps a page at 100
    // One lookup per item, a few at a time rather than up to 100 at once.
    await mapLimit(list, 6, w =>
      server.get('/library/all', { guid: w.guid }).then(mc => (mc.Metadata || [])[0] || null, () => null).then(hit => {
        if (hit) mine.push(hit);
        else missing.push(remoteOf(w, w.year || ''));
        paint();
      }));
    await actsP;
    return compose(true);
  }, { bar: 'watchlist' }));
}

// Explore: Plex Discover's suggestion rows. A title on the primary server or a
// connected secondary server opens (or plays) as usual; one that isn't offers
// the Watchlist.
const localByGuid = new Map();
const sharedByGuid = new Map();
onUserChange(() => { localByGuid.clear(); sharedByGuid.clear(); });
function findLocal(it) {
  if (!localByGuid.has(it.guid)) {
    localByGuid.set(it.guid, session.server.get('/library/all', { guid: it.guid })
      .then(mc => (mc.Metadata || [])[0] || null, () => null));
  }
  return localByGuid.get(it.guid);
}

function findShared(it) {
  if (!session.shared.length) return Promise.resolve(null);
  if (!sharedByGuid.has(it.guid)) {
    sharedByGuid.set(it.guid, Promise.all(session.shared.map(srv =>
      srv.get('/library/all', { guid: it.guid })
        .then(mc => {
          const hit = (mc.Metadata || [])[0];
          return hit ? { server: srv, item: hit } : null;
        }, () => null)
    )).then(list => list.find(Boolean) || null));
  }
  return sharedByGuid.get(it.guid);
}

function remoteItem(w) {
  const kind = w.type === 'show' ? 'Show' : 'Movie';
  return { type: w.type, title: w.title, year: w.year, thumb: w.thumb, guid: w.guid, summary: w.summary,
    ratingKey: 'discover:' + w.ratingKey, sub: [w.year, kind].filter(Boolean).join('  ·  '), remote: true };
}

// The Watchlist as Explore's lists show it (Discover id → on). Read from
// plex.tv each time Explore or one of its lists opens; OK on a title changes it.
const wlNow = new Map();
onUserChange(() => wlNow.clear());
async function loadWatchlist() {
  const wl = await watchlist(0, 100).then(r => r.items, () => []); // plex.tv caps a page at 100
  wlNow.clear();
  wl.forEach(w => { const id = discoverId(w); if (id) wlNow.set(id, true); });
}
function syncWatchlist(items) {
  items.forEach(it => { const id = discoverId(it); if (wlNow.has(id)) it.watchlisted = wlNow.get(id); });
}

async function openRemote(it, onWlChange) {
  const local = await findLocal(it);
  if (local) { openItem(local); return; }
  const shared = await findShared(it);
  if (shared) { openItem(shared.item); return; }
  if ((it.type === 'movie' || it.type === 'show') && (seerrEnabled() || discoverId(it))) {
    openRequestTitle(it);
    return;
  }
  showRemoteMenu(it, onWlChange);
}

function showRemoteMenu(it, onWlChange, anchor = null) {
  const id = discoverId(it);
  const cached = isWatchlistedCached(id);
  let on = cached != null ? cached : !!it.watchlisted;
  const wl = {
    icon: on ? icons.bookmarkFilled : icons.bookmark,
    label: on ? 'Remove from Watchlist' : 'Add to Watchlist',
    run: () => setWatchlisted(id, !on).then(() => {
      it.watchlisted = !on;
      if (onWlChange) onWlChange(id, !on);
    }, e => error('watchlist failed', e)),
  };
  // Rated in plex.tv, as Plex's own apps rate what you don't have.
  let rating = 0;
  const rate = {
    icon: icons.star, label: 'Rate…',
    run: () => showRating({ title: 'Rate', subtitle: it.title, value: rating,
      onSave: r => rateDiscover(id, r).catch(e => error('rating failed', e)) }),
  };
  const rows = requestRows(it).concat(id ? [wl, rate] : []);
  showMenu({ title: it.title, subtitle: (it.sub ? it.sub + '  ·  ' : '') + 'not in your library', items: rows.length ? rows : [{ label: 'Nothing to do here', run: () => {} }], anchor, beside: !!anchor });
  if (id) onWatchlist(id).then(v => { on = v; relabel(wl, v ? 'Remove from Watchlist' : 'Add to Watchlist', null, v ? icons.bookmarkFilled : icons.bookmark); }, () => {});
  if (id) discoverRatings([id]).then(r => { rating = r[id] || 0; if (rating) relabel(rate, 'Your rating', starIcons(rating)); }, () => {});
}

async function playRemote(it, onWlChange) {
  const local = await findLocal(it);
  if (local) { playItem(local); return; }
  const shared = await findShared(it);
  if (shared) playItem(shared.item); else openRemote(it, onWlChange);
}

// A trailer from a row or a list, played from Plex's video CDN as a title's
// page plays its own.
function playClip(it) {
  Promise.all([
    trailerStream({ partPath: it.partPath }),
    clipTitleId(it.trailer).catch(() => null),
  ]).then(([url, watchlistId]) => {
    router.push(PlayerScreen(Object.assign({}, it.trailer, {
      ratingKey: undefined, key: undefined, type: 'clip', subtype: 'trailer', streamUrl: url,
      title: it.title, thumb: it.thumb, art: it.art, Image: undefined,
    }), { offset: 0, watchlistId: watchlistId || discoverId(it) }));
  }, e => error('trailer failed', e));
}

// A Discover item as a tile: a title (remote), a trailer (plays on OK), or a
// list such as an award, with its titles (opens as a grid). null: nothing to
// show or play.
function discoverTile(w) {
  if (w.isDirectory) return w.key ? browseTile(w) : null;
  if (w.type === 'movie' || w.type === 'show') return remoteItem(w);
  if (w.type === 'clip') {
    const part = w.Media && w.Media[0] && w.Media[0].Part && w.Media[0].Part[0];
    if (!part || !part.key) return null;
    const pid = clipParentId(w);
    const guid = w.parentGuid || w.grandparentGuid || (pid ? 'plex://movie/' + pid : '') || w.guid || '';
    return { type: 'clip', title: w.title, thumb: w.thumb, art: w.art, summary: w.summary, sub: 'Trailer',
      guid, ratingKey: 'discover:' + w.ratingKey, trailer: w, partPath: part.key, remote: true };
  }
  if (!w.key || w.type === 'person' || w.type === 'episode' || w.type === 'season') return null;
  return browseTile(w);
}

function browseTile(w) {
  const icon = icons.awardIcon(w.title);
  return { type: 'browse', title: w.title, thumb: icon ? '' : w.thumb, art: icon ? '' : w.art, icon, key: w.key, sub: '', ratingKey: 'browse:' + w.key, remote: true };
}

// What OK (or Play) does on one of Explore's tiles. ctx: { filters, wlChange }.
async function menuRemote(it, onWlChange, anchor = null) {
  const local = await findLocal(it);
  if (local) { itemMenu(local, { anchor, beside: !!anchor }); return; }
  const shared = await findShared(it);
  if (shared) { itemMenu(shared.item, { anchor, beside: !!anchor }); return; }
  showRemoteMenu(it, onWlChange, anchor);
}

// The movie or show a trailer is for, asked for once. markLibrary looks it up as
// the rows load, so holding OK on a trailer opens its menu as fast as a poster's.
const clipTitles = new Map(); // the trailer's ratingKey → its title, or null
onUserChange(() => clipTitles.clear());
function findClipTitle(it) {
  const key = it.ratingKey;
  if (!clipTitles.has(key)) {
    const load = async () => {
      let m = await discoverMetadata(await clipTitleId(it.trailer));
      if (m && (m.type === 'season' || m.type === 'episode')) m = await discoverMetadata(m.grandparentRatingKey || m.parentRatingKey);
      return m && (m.type === 'movie' || m.type === 'show') ? m : null;
    };
    const asked = load().catch(() => null).then(m => {
      if (!m && clipTitles.get(key) === asked) clipTitles.delete(key); // ask again next time
      return m;
    });
    clipTitles.set(key, asked);
  }
  return clipTitles.get(key);
}

async function menuClip(it, onWlChange, anchor = null) {
  const screen = router.top();
  const title = await findClipTitle(it);
  if (router.top() !== screen || router.hasModal()) return; // moved on meanwhile
  menuRemote(title || Object.assign({}, it, { type: /^plex:\/\/show\//.test(it.guid) ? 'show' : 'movie' }), onWlChange, anchor);
}

function remoteAction(it, ctx, mode, anchor = null) {
  if (it.type === 'clip') { if (mode === 'menu') menuClip(it, ctx.wlChange, anchor); else playClip(it); }
  else if (it.type === 'browse') { if (mode !== 'menu') openBrowse(it, ctx.filters); }
  else if (mode === 'play') playRemote(it, ctx.wlChange);
  else if (mode === 'menu') menuRemote(it, ctx.wlChange, anchor);
  else openRemote(it, ctx.wlChange);
}

// Explore's filters, and what they hide.
const shown = (it, f) =>
  !(f.inLibrary && it.inLibrary) &&
  !(f.inShared && it.sharedServer) &&
  !(f.watchlisted && it.watchlisted);

// The top bar's filter buttons. onChange(ctx) after a press, ctx as the screen gave it.
function filterTools(f, onChange) {
  const tools = [
    { icon: icons.stack, label: 'Hide in library', active: () => f.inLibrary,
      run: ctx => { f.inLibrary = !f.inLibrary; onChange(ctx); } },
  ];
  if (session.shared.length) {
    tools.push({ icon: PEOPLE, label: 'Hide on other servers', active: () => f.inShared,
      run: ctx => { f.inShared = !f.inShared; onChange(ctx); } });
  }
  tools.push({ icon: () => (f.watchlisted ? icons.bookmarkFilled : icons.bookmark), label: 'Hide Watchlist', active: () => f.watchlisted,
    run: ctx => { f.watchlisted = !f.watchlisted; onChange(ctx); } });
  return tools;
}

// fn, at most once per 150 ms however often it's asked: a row or grid redraws
// as the library's answers come in, not once per answer.
function soon(fn) {
  let t = 0;
  return () => { if (!t) t = setTimeout(() => { t = 0; fn(); }, 150); };
}

// Trailers called just "Season 5": the show's name first, the season under it.
function nameTrailers(items, alive, onFound) {
  mapLimit(items.filter(it => it.type === 'clip' && isSeasonName(it.title)), 4, it => {
    if (!alive()) return Promise.resolve();
    return clipShowTitle(it.trailer).then(show => {
      if (!show) { log('explore: no show named for trailer', it.title, Object.keys(it.trailer).join(',')); return; }
      it.sub = it.title + '  ·  Trailer';
      it.title = show;
      if (alive()) onFound();
    }, () => {});
  });
}

// Asks the primary library and any connected secondary servers, title by title
// (a few at a time), which of the Discover titles they have, marking inLibrary
// and sharedServer. onFound runs as each answer lands.
function markLibrary(items, alive, onFound) {
  nameTrailers(items, alive, onFound);
  mapLimit(items.filter(it => it.type === 'clip'), 4, it => (alive()
    ? findClipTitle(it).then(m => m && Promise.all([findLocal(m), findShared(m)]))
    : Promise.resolve()));
  const byGuid = new Map();
  for (const it of items) {
    if (!it.guid || (it.type !== 'movie' && it.type !== 'show' && it.type !== 'clip')) continue;
    if (!byGuid.has(it.guid)) byGuid.set(it.guid, []);
    byGuid.get(it.guid).push(it);
  }
  return mapLimit(Array.from(byGuid.values()), 8, list => {
    if (!alive()) return Promise.resolve();
    return Promise.all([findLocal(list[0]), findShared(list[0])]).then(([local, shared]) => {
      if ((!local && !shared) || !alive()) return;
      list.forEach(m => {
        if (local) m.inLibrary = true;
        if (shared) m.sharedServer = shared.server;
      });
      onFound();
    });
  });
}

// A list from Discover (an award, a collection): if Discover returns multiple
// hubs (e.g. Academy Awards' Top Winners, The Nominees Are, Browse by Decade),
// show them as separate rows; otherwise show a single grid.
function openBrowse(it, filters) {
  let hubs = [];
  let screen = null;
  const alive = () => !!screen && screen.alive;
  const redraw = () => { if (alive()) screen.show(groups()); };
  const redrawSoon = soon(redraw);
  const ctx = {
    filters,
    wlChange: (id, next) => { wlNow.set(id, next); redraw(); },
  };
  function groups() {
    return hubs.map(hb => {
      syncWatchlist(hb.items);
      return {
        title: hb.title,
        items: hb.items.filter(x => shown(x, filters)),
        wide: hb.items.length > 0 && hb.items.every(x => x.type === 'clip'),
        onSelect: x => remoteAction(x, ctx),
        onMenu: (x, anchor) => remoteAction(x, ctx, 'menu', anchor),
        onPlay: x => remoteAction(x, ctx, 'play'),
      };
    });
  }
  const tools = filterTools(filters, c => { c.refreshTools(); redraw(); });
  screen = RowsScreen(it.title, async emit => {
    emit([{ title: it.title, items: wireframe() }]);
    const [page] = await Promise.all([browseDiscoverPage(it.key), loadWatchlist()]);
    if (!alive()) return [];
    if (page.hubs && page.hubs.length > 1) {
      hubs = page.hubs.map(hb => ({ title: hb.title, items: hb.items.map(discoverTile).filter(Boolean) }));
      hubs.forEach(hb => markLibrary(hb.items, alive, redrawSoon));
      return groups();
    }
    const flat = page.hubs ? page.hubs[0].items : (page.items || []);
    let all = flat.map(discoverTile).filter(Boolean);
    let gridScreen = null;
    const gridAlive = () => !!gridScreen && gridScreen.alive;
    const gridRedrawSoon = soon(() => { if (gridAlive()) gridScreen.redraw(); });
    const gridCtx = {
      filters,
      wlChange: (id, next) => {
        wlNow.set(id, next);
        syncWatchlist(all);
        if (filters.inLibrary || filters.inShared || filters.watchlisted) gridScreen.reload(); else gridScreen.redraw();
      },
    };
    const gridTools = filterTools(filters, c => { c.refresh(); c.reload(); });
    gridScreen = HubScreen({ title: it.title, loadAll: async () => {
      syncWatchlist(all);
      const marking = markLibrary(all, gridAlive, gridRedrawSoon);
      if (filters.inLibrary || filters.inShared) await marking;
      return all.filter(x => shown(x, filters));
    } }, {
      select: x => remoteAction(x, gridCtx),
      menu: (x, anchor) => remoteAction(x, gridCtx, 'menu', anchor),
      play: x => remoteAction(x, gridCtx, 'play'),
      tools: gridTools,
    });
    router.replace(gridScreen);
    return [];
  }, { tools });
  router.push(screen);
}

export function openExplore() {
  localByGuid.clear(); // the library may have changed since
  sharedByGuid.clear();
  let hubs = []; // [{ title, items }] as tiles (discoverTile)
  const filters = { inLibrary: false, inShared: false, watchlisted: false };
  let screen = null;
  const alive = () => !!screen && screen.alive;
  const redraw = () => { if (alive()) screen.show(groups()); };
  const redrawSoon = soon(redraw);
  const ctx = {
    filters,
    wlChange: (id, next) => { wlNow.set(id, next); redraw(); },
  };

  // The rows as they're shown: the filters applied, and a row of trailers wide.
  function groups() {
    return hubs.map(hb => {
      if (hb.items === null) {
        return {
          title: hb.title,
          items: wireframe(),
          onSelect: it => remoteAction(it, ctx),
          onMenu: (it, anchor) => remoteAction(it, ctx, 'menu', anchor),
          onPlay: it => remoteAction(it, ctx, 'play'),
        };
      }
      syncWatchlist(hb.items);
      return {
        title: hb.title,
        items: hb.items.filter(it => shown(it, filters)),
        wide: hb.items.length > 0 && hb.items.every(it => it.type === 'clip'),
        onSelect: it => remoteAction(it, ctx),
        onMenu: (it, anchor) => remoteAction(it, ctx, 'menu', anchor),
        onPlay: it => remoteAction(it, ctx, 'play'),
      };
    });
  }

  const tools = filterTools(filters, c => { c.refreshTools(); redraw(); });
  // Wireframe first (titles and spacing as soon as the hub list lands), then
  // each hub's posters and library badges fill in as they arrive.
  const queueLibrary = (items, rowIdx) => {
    if (rowIdx < 3) { markLibrary(items, alive, redrawSoon); return; }
    setTimeout(() => { if (alive()) markLibrary(items, alive, redrawSoon); }, 400 + (rowIdx - 3) * 180);
  };
  const absorbed = [];
  const absorb = pages => {
    if (!hubs.length) hubs = pages.map(hb => ({ title: hb.title, items: null }));
    pages.forEach((hb, i) => {
      if (hb.items === null) return;
      const prev = absorbed[i] || 0;
      if (prev && hb.items.length <= prev) return;
      absorbed[i] = hb.items.length;
      if (!prev) {
        const items = hb.items.map(discoverTile).filter(Boolean);
        hubs[i] = { title: hb.title, items };
        syncWatchlist(items);
        queueLibrary(items, i);
      } else {
        const extra = hb.items.slice(prev).map(discoverTile).filter(Boolean);
        if (extra.length) {
          hubs[i] = { title: hb.title, items: hubs[i].items.concat(extra) };
          syncWatchlist(extra);
          queueLibrary(extra, i);
        }
      }
    });
  };
  screen = RowsScreen('Explore', async emit => {
    emit([{ title: '\u00a0', items: wireframe() }, { title: '\u00a0', items: wireframe() }, { title: '\u00a0', items: wireframe() }]);
    let emitTimer = 0;
    let emittedOnce = false;
    const emitCoalesced = () => {
      if (!emittedOnce) { emittedOnce = true; emit(groups()); return; }
      if (emitTimer) return;
      emitTimer = setTimeout(() => { emitTimer = 0; if (alive()) emit(groups()); }, 220);
    };
    const pagesP = exploreHubs(20, partial => { absorb(partial); emitCoalesced(); }, alive);
    const watchlistP = loadWatchlist().then(() => { if (hubs.length) emitCoalesced(); });
    const [pages] = await Promise.all([pagesP, watchlistP]);
    clearTimeout(emitTimer);
    emitTimer = 0;
    absorb(pages);
    return groups();
  }, { tools, bar: 'explore' });
  router.push(screen);
}

function openWatchlistAgain() {
  router.back();
  openWatchlist();
}

// A group of collections (collections sharing a label), on top of Collections.
export function openCollectionGroup(section, group) {
  router.push(LibraryScreen(section, { group }));
}

export function openCollections(section) {
  router.push(LibraryScreen(section, { collections: true, tabs: true }));
}

// Home's Collections entry: one library's collections as its grid, or with
// several, a row for each library.
export function openAllCollections(sections) {
  if (sections.length === 1) { openCollections(sections[0]); return; }
  router.push(RowsScreen('Collections', async () => {
    const lists = await Promise.all(sections.map(s => session.server.collections(s.key, 0, 100).catch(() => ({ items: [] }))));
    return sections.map((s, i) => ({
      title: s.title,
      items: lists[i].items.map(c => Object.assign({ librarySectionID: s.key }, c)),
      onMenu: (c, anchor) => shelfMenu(c, { anchor, beside: !!anchor }),
    }));
  }, { bar: 'collections' }));
}

export function openCollection(collection, section) {
  section = section || { key: collection.librarySectionID, type: collection.subtype === 'show' ? 'show' : 'movie', title: collection.librarySectionTitle };
  router.push(LibraryScreen(section, { collection }));
}

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// fn over list with at most n calls in flight; results in list order.
async function mapLimit(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
  return out;
}

// Play movies in random order, one after another (up-next between them).
// From whole libraries the server picks at random; a collection can't be
// sorted server side, so pick random positions in it instead.
export async function shuffle({ sections = [], collection = null, total = 0, unwatched = false }) {
  const server = session.server;
  let picks = [];
  try {
    if (collection) {
      const at = shuffled(Array.from({ length: total }, (_, i) => i)).slice(0, SHUFFLE_SIZE);
      const pages = await Promise.all(at.map(i => server.collectionItems(collection.ratingKey, i, 1)));
      picks = pages.map(p => p.items[0]).filter(Boolean);
    } else {
      const lists = await Promise.all(sections.map(s =>
        server.items(s.key, 0, SHUFFLE_SIZE, { sort: 'random', type: s.type === 'show' ? 4 : 1, unwatched })));
      picks = shuffled([].concat.apply([], lists.map(l => l.items))).slice(0, SHUFFLE_SIZE);
    }
  } catch (e) {
    error('shuffle failed', e);
    return;
  }
  picks = picks.filter(m => (m.type === 'movie' || m.type === 'episode') && !(unwatched && m.viewCount));
  if (picks.length) playItem(picks[0], { offset: 0, queue: picks.slice(1) });
}

// A film series (a collection) in order of release: from the one part-
// watched, else the first not yet seen, the rest queued after it.
export async function playSaga(collection) {
  let films = [];
  try {
    films = (await session.server.page('/library/collections/' + collection.ratingKey + '/children', 0, 100)).items;
  } catch (e) {
    error('film series failed', e);
    return;
  }
  const date = m => m.originallyAvailableAt || String(m.year || 0);
  films = films.filter(m => m.type === 'movie').sort((a, b) => (date(a) < date(b) ? -1 : date(a) > date(b) ? 1 : 0));
  if (!films.length) return;
  let at = films.findIndex(m => m.viewOffset);
  if (at < 0) at = Math.max(0, films.findIndex(m => !m.viewCount));
  playItem(films[at], { offset: films[at].viewOffset || 0, queue: films.slice(at + 1) });
}

// The show's episode order, as the server offers it (its showOrdering
// setting); a new one has Plex refresh the show into its new seasons.
async function episodeOrderMenu(item, changed) {
  const server = serverOf(item);
  const s = (await server.titlePrefs(item.ratingKey).catch(() => [])).find(x => x.id === 'showOrdering');
  const choices = String((s && s.enumValues) || '').split('|').filter(Boolean).map(pair => {
    const i = pair.indexOf(':');
    return i < 0 ? [pair, pair] : [pair.slice(0, i), pair.slice(i + 1)];
  });
  if (!choices.length) {
    showMenu({ title: 'Episode order', subtitle: 'The server has no episode order for this show (its agent may be an older one).', items: [{ label: 'OK', run: () => {} }] });
    return;
  }
  const current = String(s.value != null && s.value !== '' ? s.value : s.default || '');
  showMenu({ title: 'Episode order', subtitle: item.title, items: choices.map(([value, label]) => ({
    label, on: value === current,
    run: () => {
      if (value === current) return;
      server.setTitlePref(item.ratingKey, 'showOrdering', value).then(() => server.refreshTitle(item.ratingKey)).then(() => {
        changed();
        showMenu({ title: 'Episode order: ' + label, subtitle: 'Plex is refreshing “' + item.title + '”: its seasons and episodes change once that\'s done.', items: [{ label: 'OK', run: () => {} }] });
      }, e => showMenu({ title: 'Couldn\'t change the episode order', subtitle: e.message, items: [{ label: 'OK', run: () => {} }] }));
    },
  })) });
}

// Delete a title and its files, after asking.
function deleteMenu(item, { onPage, changed }) {
  const name = item.type === 'episode' ? item.grandparentTitle + ' ' + episodeLabel(item) : item.title;
  showMenu({
    title: 'Delete “' + name + '”?', subtitle: 'Its files are deleted from the server, for everyone. This can\'t be undone.',
    items: [
      { icon: icons.restart, label: 'Keep it', run: () => {} },
      { icon: icons.close, label: 'Delete ' + item.type, run: () => {
        serverOf(item).deleteTitle(item.ratingKey).then(() => {
          // Its own page goes; the screen under it loads afresh when shown.
          if (onPage) { serverOf(item).invalidate(); router.back(); } else changed();
        }, e => {
          const refused = e && (e.status === 401 || e.status === 403);
          showMenu({ title: 'Couldn\'t delete “' + name + '”', items: [{ label: 'OK', run: () => {} }],
            subtitle: refused ? 'The server doesn\'t allow it: Plex settings → Library → Allow media deletion.' : e.message });
        });
      } },
    ],
  });
}

// A show's or season's episodes, in order or shuffled, played back to back.
export async function playEpisodes(item, { random = false } = {}) {
  const server = serverOf(item);
  let eps = [];
  try {
    eps = item.type === 'season' ? await server.children(item.ratingKey) : await server.allLeaves(item.ratingKey);
  } catch (e) {
    error('episodes failed', e);
    return;
  }
  eps = eps.filter(e => e.type === 'episode');
  // A whole show: from S1E1, without Specials (Plex lists season 0 first),
  // unless specials are all it has. The Specials season itself plays them.
  if (item.type === 'show' && eps.some(e => e.parentIndex !== 0)) eps = eps.filter(e => e.parentIndex !== 0);
  if (random) eps = shuffled(eps);
  if (eps.length) playItem(eps[0], { offset: 0, queue: eps.slice(1) });
}

// The home Shuffle button: unwatched/all movies, unwatched/all TV shows, or anything.
export async function homeShuffle(sections) {
  const mode = pref('homeShuffle');
  const movies = sections.filter(s => s.type === 'movie');
  const shows = sections.filter(s => s.type === 'show');
  if (mode === 'all') { shuffle({ sections: movies, unwatched: false }); return; }
  if (mode === 'unwatchedShows') { shuffle({ sections: shows, unwatched: true }); return; }
  if (mode === 'allShows') { shuffle({ sections: shows, unwatched: false }); return; }
  if (mode === 'anything') { shuffle({ sections: movies.concat(shows), unwatched: false }); return; }
  shuffle({ sections: movies, unwatched: true });
}

// --- Playlists and shelves -------------------------------------------------

const PLAYLIST_MAX = 500;
const playlistKey = pl => '/playlists/' + pl.ratingKey + '/items';

// The user's video playlists as a grid; OK opens one, Play plays it.
export function openPlaylists() {
  router.push(HubScreen({ title: 'Playlists', key: '/playlists?playlistType=video' }, {
    select: openPlaylist,
    play: pl => playPlaylist(pl),
    menu: (pl, reload, anchor) => shelfMenu(pl, { onChange: reload, anchor, beside: !!anchor }),
  }));
}

// One playlist: its items in order, with Play and Shuffle above the grid.
export function openPlaylist(pl) {
  pl = Object.assign({ type: 'playlist' }, pl); // from a shelf: just its key and title
  const audio = pl.playlistType === 'audio';
  const menu = (item, reload) => itemMenu(item, { playlist: pl, onChange: reload });
  router.push(HubScreen({ title: pl.title, key: playlistKey(pl), $srv: pl.$srv }, {
    select: item => (item.type === 'track' ? playPlaylist(pl, { from: item }) : item.type === 'episode' ? selectEpisode(item) : openItem(item)),
    menu,
    play: item => playPlaylist(pl, { from: item }),
    square: audio,
    tools: [
      { icon: icons.play, label: 'Play', run: () => playPlaylist(pl) },
      { icon: icons.shuffle, label: 'Shuffle', run: () => playPlaylist(pl, { random: true }) },
      { icon: icons.bookmark, label: () => (inBar(pl.ratingKey) || onHome(pl.ratingKey) ? 'Pinned' : 'Pin'),
        run: ({ refresh, el }) => shelfMenu(pl, { onPage: true, anchor: el, onChange: refresh }) },
    ],
  }));
}

// A whole playlist back to back (from one item on, or shuffled).
export async function playPlaylist(pl, { random = false, from = null } = {}) {
  let list = [];
  try {
    list = (await serverOf(pl).page(playlistKey(pl), 0, PLAYLIST_MAX)).items;
  } catch (e) {
    error('playlist failed', e);
    return;
  }
  list = list.filter(m => m.type === 'movie' || m.type === 'episode' || m.type === 'clip' || m.type === 'track');
  if (from) list = list.slice(Math.max(0, list.findIndex(m => m.playlistItemID === from.playlistItemID)));
  if (random) list = shuffled(list);
  if (list.length) playItem(list[0], { offset: from ? from.viewOffset || 0 : 0, queue: list.slice(1) });
}

// A pinned shelf from Home's top bar: a collection opens like a library's
// collection, a playlist as above.
export function openShelf(shelf) {
  if (shelf.kind === 'playlist') openPlaylist({ ratingKey: shelf.ratingKey, title: shelf.title });
  else openCollection({ ratingKey: shelf.ratingKey, title: shelf.title, librarySectionID: shelf.sectionKey, subtype: shelf.sectionType });
}

// Hold OK on a collection or playlist: for this user, pin it in Home's top
// bar and/or show it as a Home row (each on its own). onPage: from the
// playlist's own page, which has Play and Shuffle buttons already.
export function shelfMenu(item, { onChange, onPage = false, anchor = null, beside = false } = {}) {
  const pinned = shelfFor(item.ratingKey);
  const bar = inBar(item.ratingKey);
  const row = onHome(item.ratingKey);
  const done = () => { if (onChange) onChange(); };
  const items = [];
  if (!onPage && (item.type === 'playlist' || (pinned && pinned.kind === 'playlist'))) {
    items.push({ icon: icons.play, label: 'Play', run: () => playPlaylist(item) });
    items.push({ icon: icons.shuffle, label: 'Shuffle', run: () => playPlaylist(item, { random: true }) });
    items.push(null);
  }
  items.push(bar
    ? { icon: icons.close, label: 'Remove from the top bar', run: () => { unpinShelf(item.ratingKey); done(); } }
    : { icon: icons.bookmark, label: 'Pin in the top bar', run: () => { pinShelf(item); done(); } });
  items.push(row
    ? { icon: icons.close, label: 'Remove row from Home', run: () => { setShelfOnHome(item, false); done(); } }
    : { icon: icons.home, label: 'Show as a Home row', run: () => { setShelfOnHome(item, true); done(); } });
  const what = (item.type || (pinned && pinned.kind)) === 'playlist' ? 'Playlist' : 'Collection';
  // Admins: rename or delete a collection (for everyone; not a playlist,
  // which is this user's own and edited in Plex).
  if (what === 'Collection' && isAdmin()) {
    items.push(null);
    if (item.smart) items.push({ icon: icons.filter, label: 'Edit rules…', run: () => editSmartCollection({ collection: item, onDone: done }) });
    items.push({ icon: icons.collection, label: 'Group…', run: () => pickCollectionGroup(item, done) });
    items.push({ icon: icons.sort, label: 'Rename collection…', run: () => renameCollectionPrompt(item, done) });
    items.push({ icon: icons.close, label: 'Delete collection…', run: () => deleteCollectionConfirm(item, done) });
  }
  const where = [bar ? 'in the top bar' : '', row ? 'a Home row' : ''].filter(Boolean).join(' and ');
  showMenu({ title: item.title, subtitle: what + (pinned && where ? ' · ' + where + ' for ' + who() : ' · for ' + who()), items, anchor, beside });
}

const who = () => (session.user && session.user.title) || 'this user';

// --- Collections (admins; they change the library for everyone) --------------

// Group…: the groups the library's collections are in, New group…, No
// group. Collections in one group show as one tile in Collections.
async function pickCollectionGroup(col, done) {
  const server = session.server;
  const sec = await sectionOf(col);
  if (!sec) return;
  const full = await server.metadata(col.ratingKey).catch(() => null);
  const current = ((full && full.Label) || []).map(l => l.tag);
  const groups = (await server.collectionLabels(sec).catch(() => [])).map(d => d.title);
  const set = g => server.setCollectionGroup(sec, col.ratingKey, g, current).then(() => { server.invalidate(); if (done) done(); }, e => {
    error('collection group failed', e);
    showMenu({ title: 'Couldn\'t change its group', subtitle: e.message, items: [{ label: 'OK', run: () => {} }] });
  });
  const items = groups.map(g => ({ icon: icons.collection, label: g, on: current.indexOf(g) >= 0, run: () => { if (current.indexOf(g) < 0) set(g); } }));
  items.push({ icon: icons.sort, label: 'New group…', run: async () => {
    const name = await showPrompt({ title: 'New group', value: '', placeholder: 'Group name' });
    if (name && name.trim()) set(name.trim());
  } });
  if (current.length) items.push({ icon: icons.close, label: 'No group', run: () => set(null) });
  showMenu({ title: 'Group “' + (col.title || '') + '”', subtitle: 'Collections in the same group show as one tile in Collections, once there are two', items });
}

async function sectionOf(item) {
  if (item.librarySectionID) return String(item.librarySectionID);
  const full = await serverOf(item).metadata(item.ratingKey).catch(() => null);
  return full && full.librarySectionID ? String(full.librarySectionID) : null;
}

async function renameCollectionPrompt(col, done) {
  const title = await showPrompt({ title: 'Rename collection', value: col.title, placeholder: 'Collection name' });
  if (!title || !title.trim() || title.trim() === col.title) return;
  const server = session.server;
  try {
    const sec = await sectionOf(col);
    await server.renameCollection(sec, col.ratingKey, title.trim());
    renameShelf(col.ratingKey, title.trim());
    server.invalidate();
    done();
  } catch (e) {
    error('rename collection failed', e);
    // 409: the name is taken (Plex keeps a deleted collection's for a while too).
    showMenu({ title: e.status === 409 ? 'That name is taken' : 'Couldn\'t rename it',
      subtitle: e.status === 409 ? 'There\'s already a collection called “' + title.trim() + '”. Try another name.' : e.message,
      items: [{ icon: icons.check, label: 'OK', run: () => {} }] });
  }
}

function deleteCollectionConfirm(col, done) {
  showMenu({ title: 'Delete “' + col.title + '”?', subtitle: 'For everyone on this server. The movies and shows in it stay.', items: [
    { icon: icons.close, label: 'Delete collection', run: () => session.server.deleteCollection(col.ratingKey).then(() => {
      forgetShelf(col.ratingKey);
      session.server.invalidate();
      done();
    }, e => error('delete collection failed', e)) },
    { icon: icons.restart, label: 'Keep it', run: () => {} },
  ], start: 1 });
}

// What a collection can hold: movies and shows. An episode or season adds
// its show.
export function collectionTarget(item) {
  if (item.type === 'movie' || item.type === 'show') return item;
  if (item.type === 'episode' && item.grandparentRatingKey) {
    return { ratingKey: item.grandparentRatingKey, title: item.grandparentTitle, type: 'show', librarySectionID: item.librarySectionID, $srv: item.$srv };
  }
  if (item.type === 'season' && item.parentRatingKey) {
    return { ratingKey: item.parentRatingKey, title: item.parentTitle, type: 'show', librarySectionID: item.librarySectionID, $srv: item.$srv };
  }
  return null;
}

// Item menu → Add to collection: this library's collections (not smart
// ones, which fill themselves), or a new one.
export async function addToCollectionMenu(item, changed = () => {}) {
  const server = serverOf(item);
  const sec = await sectionOf(item);
  if (!sec) return;
  let cols = [];
  try {
    cols = (await server.collections(sec, 0, 300)).items.filter(c => !c.smart);
  } catch (e) {
    error('collections failed', e);
  }
  const add = c => server.addToCollection(c.ratingKey, item.ratingKey).then(changed, e => error('add to collection failed', e));
  showMenu({
    title: 'Add to collection',
    subtitle: item.title + '  ·  everyone on this server sees collections',
    items: cols.map(c => ({ icon: icons.collection, label: c.title, run: () => add(c) })).concat(cols.length ? [null] : [], [{
      icon: icons.collection, label: 'New collection…', run: async () => {
        const title = await showPrompt({ title: 'Name the collection', placeholder: 'Collection name' });
        if (title && title.trim()) server.createCollection(sec, item.type === 'show' ? 2 : 1, title.trim(), item.ratingKey).then(changed, e => error('new collection failed', e));
      },
    }]),
  });
}

// Item menu → Add to playlist: the user's playlists, or a new one.
export async function addToPlaylistMenu(item) {
  // Playlists are per server: a shared title goes in your playlists there.
  const server = serverOf(item);
  const kind = item.type === 'track' || item.type === 'album' || item.type === 'artist' ? 'audio' : 'video';
  let lists = [];
  try {
    lists = (await server.playlists(kind)).filter(pl => !pl.smart);
  } catch (e) {
    error('playlists failed', e);
  }
  const add = pl => server.addToPlaylist(pl.ratingKey, item.ratingKey).then(() => server.invalidate(), e => error('add to playlist failed', e));
  showMenu({
    title: 'Add to playlist',
    subtitle: item.title,
    items: lists.map(pl => ({ icon: icons.list, label: pl.title, run: () => add(pl) })).concat(lists.length ? [null] : [], [{
      icon: icons.list, label: 'New playlist…', run: async () => {
        const title = await showPrompt({ title: 'Name the playlist', placeholder: 'Playlist name' });
        if (title && title.trim()) server.createPlaylist(title.trim(), item.ratingKey, kind).then(() => server.invalidate(), e => error('new playlist failed', e));
      },
    }]),
  });
}

export function openPerson(person) {
  router.push(PersonScreen(person));
}

export function openSearch() {
  router.push(SearchScreen());
}

export function openInsights() {
  router.push(InsightsScreen({ createDiary: opts => DiaryScreen(Object.assign({ openItem, openRemote: openRequestTitle, embedded: true }, opts)) }));
}

export function openSettings() {
  router.push(SettingsScreen());
}

// The item menu (hold OK on a tile). continueWatching: the tile is in that
// row, so it can be removed from it. onChange runs after anything that
// changes watched state or lists, so the screen can refresh.
// onPage: opened from the item's own detail page (no "Go to details").
function rateMenu(item, act) {
  showRating({ title: 'Rate', subtitle: item.title, value: item.userRating,
    onSave: r => act(() => serverOf(item).rate(item.ratingKey, r))() });
}

// The title to search for when fixing a match: the file or folder name (the
// current title is the wrong match), cleaned of year, quality and dots.
async function matchQuery(item) {
  const server = serverOf(item);
  let path = '';
  try {
    const full = await server.metadata(item.ratingKey);
    path = item.type === 'show'
      ? ((full.Location || [])[0] || {}).path || ''
      : (((full.Media || [])[0] || {}).Part || [{}])[0].file || '';
  } catch (e) { /* fall back to the title */ }
  let name = path.split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,4}$/i, '');
  // The last year in the name, so "1917.2019" searches for 1917 from 2019.
  const years = name.match(/\b(19|20)\d\d\b/g) || [];
  const year = years[years.length - 1];
  if (year) name = name.slice(0, name.lastIndexOf(year));
  name = name.replace(/[._]/g, ' ').replace(/[([\s-]+$/, '').replace(/\s+/g, ' ').trim();
  return { title: name || item.title, year: year || (name ? undefined : item.year) };
}

async function fixMatch(item, changed) {
  showFixMatch(item, await matchQuery(item), changed);
}

// extra: items for the top of the menu (the detail page's audio and subtitles);
// focus: the row focused first (one of them, coming back from its list).
// "Details and request" for a title that isn't in the library: its page, as
// Seerr has it (or Plex's catalogue, without Seerr).
function requestRows(it) {
  return (seerrEnabled() || discoverId(it)) && (it.type === 'movie' || it.type === 'show') ? [{ icon: icons.info, label: 'Details and request', run: () => openRequestTitle(it) }] : [];
}

export function openRequestTitle(it) {
  router.push(RequestTitleScreen(it, { openItem }));
}

// A title from Plex's catalogue: your copy if the library has it, otherwise
// its Details and request page.
export async function openTitle(it) {
  const local = await findLocal(it);
  if (local) openItem(local); else openRequestTitle(it);
}

export function itemMenu(item, { continueWatching = false, onPage = false, onChange, playlist = null, collection = null, extra = [], focus = null, anchor = null, beside = false } = {}) {
  if (item && (item.type === 'collection' || item.type === 'playlist')) { shelfMenu(item, { onChange, anchor, beside }); return; }
  if (item && item.seerr) { openRequest(item); return; }
  // A missing season or episode: its page, and Request… (never
  // straight into Seerr: a long press mustn't ask for anything by itself).
  if (item && item.missing && seerrEnabled() && (item.type === 'episode' || item.type === 'season')) {
    const sub = item.type === 'episode' ? episodeLabel(item) + '  ' + episodeTitle(item) : item.title || '';
    showMenu({ title: item.type === 'episode' ? item.grandparentTitle || '' : item.parentTitle || '', subtitle: sub + '  ·  not in your library', items: [
      { icon: icons.info, label: item.type === 'episode' ? 'Go to episode' : 'Go to season', run: () => openItem(item) },
      { icon: icons.plusCircle, label: 'Request…', run: () => openRequest(item, onChange) },
    ] });
    return;
  }
  if (item && item.remote && (item.type === 'movie' || item.type === 'show')) {
    const id = discoverId(item);
    const rows = [];
    if (!onPage) rows.push({ icon: icons.info, label: 'View details', run: () => openItem(item) });
    if (seerrEnabled()) rows.push({ icon: icons.plusCircle, label: 'Request…', run: () => openRequest(item, onChange) });
    let wl = null;
    if (id) {
      let on = !!isWatchlistedCached(id);
      wl = {
        icon: on ? icons.bookmarkFilled : icons.bookmark,
        label: on ? 'Remove from Watchlist' : 'Add to Watchlist',
        run: () => setWatchlisted(id, !on).then(() => { if (onChange) onChange(); }, e => error('watchlist failed', e)),
      };
      rows.push(wl);
    }
    showMenu({ title: item.title || '', subtitle: (item.year ? item.year + '  ·  ' : '') + 'not in your library', items: rows, anchor, beside });
    if (id && wl) onWatchlist(id).then(v => { relabel(wl, v ? 'Remove from Watchlist' : 'Add to Watchlist', null, v ? icons.bookmarkFilled : icons.bookmark); }, () => {});
    return;
  }
  if (!item || item.remote || item.missing || item.type === 'person' || item.type === 'review') return;
  if (item.type === 'artist' || item.type === 'album' || item.type === 'track') {
    const server = serverOf(item);
    const changed = () => { server.invalidate(); if (onChange) onChange(); };
    const act = fn => () => fn().then(changed, e => error('item action failed', e));
    const nav = [];
    if (item.type === 'track') {
      nav.push({ icon: icons.play, label: 'Play', run: () => playItem(item) });
      if (playlist) nav.push({ icon: icons.play, label: 'Play playlist from here', run: () => playPlaylist(playlist, { from: item }) });
      if (item.parentRatingKey) nav.push({ icon: icons.music, label: 'Go to album', run: () => router.push(MusicScreen({ ratingKey: item.parentRatingKey, type: 'album', title: item.parentTitle, $srv: item.$srv })) });
      if (item.grandparentRatingKey) nav.push({ icon: icons.music, label: 'Go to artist', run: () => router.push(MusicScreen({ ratingKey: item.grandparentRatingKey, type: 'artist', title: item.grandparentTitle, $srv: item.$srv })) });
    } else {
      nav.push({ icon: icons.play, label: 'Play', run: () => playMusic(item) });
      nav.push({ icon: icons.shuffle, label: 'Shuffle', run: () => playMusic(item, { random: true }) });
      if (!onPage) nav.push({ icon: icons.info, label: item.type === 'album' ? 'Go to album' : 'Go to artist', run: () => openItem(item) });
      if (item.type === 'album' && item.parentRatingKey) nav.push({ icon: icons.music, label: 'Go to artist', run: () => router.push(MusicScreen({ ratingKey: item.parentRatingKey, type: 'artist', title: item.parentTitle, $srv: item.$srv })) });
    }
    const state = [
      { icon: icons.list, label: 'Add to playlist…', run: () => addToPlaylistMenu(item) },
      { icon: icons.star, label: item.userRating ? 'Your rating' : 'Rate…', end: starIcons(item.userRating), run: () => rateMenu(item, act) },
    ];
    const admin = isAdmin() && !isShared(item);
    if ((item.type === 'artist' || item.type === 'album') && admin) {
      state.push({ icon: icons.search, label: 'Fix match…', run: () => fixMatch(item, changed) });
      state.push({ icon: icons.film, label: item.type === 'album' ? 'Change album art…' : 'Change artist photo…', run: () => router.push(ArtworkScreen(item, 'poster', { onDone: changed })) });
      state.push({ icon: icons.film, label: 'Change background…', run: () => router.push(ArtworkScreen(item, 'background', { onDone: changed })) });
    }
    if (playlist && item.playlistItemID) {
      state.push({ icon: icons.close, label: 'Remove from playlist', run: act(() => server.removeFromPlaylist(playlist.ratingKey, item.playlistItemID)) });
    }
    const sub = item.type === 'track' ? [item.grandparentTitle, item.parentTitle].filter(Boolean).join('  ·  ')
      : item.type === 'album' ? [item.parentTitle, item.year].filter(Boolean).join('  ·  ') : '';
    showMenu({ title: item.title, subtitle: sub, items: nav.concat([null], state), focus, anchor, beside });
    return;
  }
  const server = serverOf(item);
  // Changing the library for everyone is the owner's: not on someone else's server.
  const admin = isAdmin() && !isShared(item);
  const changed = () => { server.invalidate(); if (onChange) onChange(); };
  const act = fn => () => fn().then(changed, e => error('item action failed', e));
  const playable = item.type === 'movie' || item.type === 'episode';
  const nav = extra.slice();
  const state = [];

  if (playable && item.viewOffset) nav.push({ icon: icons.play, label: 'Resume' + (item.duration ? ' · ' + duration(item.duration - item.viewOffset) + ' left' : ' from ' + clock(item.viewOffset)), run: () => playItem(item, { offset: item.viewOffset }) });
  if (playable) nav.push({ icon: icons.restart, label: 'Play from start', run: () => playItem(item, { offset: 0 }) });
  if (playlist && playable) nav.push({ icon: icons.play, label: 'Play playlist from here', run: () => playPlaylist(playlist, { from: item }) });
  if (playable) nav.push({ icon: icons.film, label: 'File info', run: () => showFileInfo(item) });
  if (!onPage) nav.push({ icon: icons.info, label: item.type === 'episode' ? 'Go to episode' : item.type === 'season' ? 'Go to season' : 'Go to details', run: () => openItem(item) });
  if (item.type === 'show' || item.type === 'season') {
    const what = item.type === 'show' ? 'all' : 'season';
    nav.push({ icon: icons.play, label: 'Play ' + what, run: () => playEpisodes(item) });
    nav.push({ icon: icons.shuffle, label: 'Shuffle ' + (item.type === 'show' ? 'show' : 'season'), run: () => playEpisodes(item, { random: true }) });
  }
  if (item.type === 'show' && pref('recapButton')) nav.push({ icon: icons.playRect, label: 'Recap…', run: () => recapPicker(item) });
  if (item.type === 'season' && item.index > 1 && pref('recapButton')) nav.push({ icon: icons.playRect, label: 'Recap of season ' + (item.index - 1), run: () => recapBefore(item) });
  if (item.type === 'episode' || item.type === 'season') {
    const show = item.type === 'episode' ? item.grandparentRatingKey : item.parentRatingKey;
    const title = item.type === 'episode' ? item.grandparentTitle : item.parentTitle;
    if (show) nav.push({ icon: icons.tv, label: 'Go to show', run: () => router.push(DetailScreen({ ratingKey: show, type: 'show', title, $srv: item.$srv })) });
  }

  const showLike = item.type === 'show' || item.type === 'season';
  const watched = showLike ? item.leafCount && item.viewedLeafCount >= item.leafCount : !!item.viewCount && !item.viewOffset;
  // On every server with a copy of it, not just this one.
  // A film: on the day you pick, and out of your plex.tv watch history when unwatched (ui/watchlog.js).
  const film = item.type === 'movie';
  const markUnwatched = { icon: icons.uncheck, label: 'Mark as unwatched',
    run: film ? () => unwatchLibrary(item, changed) : act(() => setWatchedEverywhere(item, false)) };
  state.push(watched ? markUnwatched : { icon: icons.check, label: film ? 'Mark as watched\u2026' : 'Mark as watched',
    run: film ? () => logLibraryWatched(item, changed) : act(() => setWatchedEverywhere(item, true)) });
  // Started and stopped: forget where it got to, so it plays from the start
  // and leaves Continue Watching. Watched before, it stays watched (scrobble
  // clears the progress too); never watched, it stays unwatched.
  if (playable && item.viewOffset) {
    const seenBefore = !!item.viewCount;
    // (Not kept off Home: an episode cleared may rightly come back as the
    // show's next one.)
    state.push({ icon: icons.restart, label: 'Clear progress · at ' + clock(item.viewOffset),
      run: act(() => (seenBefore ? server.scrobble(item.ratingKey) : server.unscrobble(item.ratingKey))) });
  }
  if (item.type === 'episode' && item.parentRatingKey) {
    state.push({ icon: icons.check, label: 'Mark season as watched', run: act(() => server.scrobble(item.parentRatingKey)) });
  }
  if (continueWatching) {
    state.push({ icon: icons.close, label: 'Remove from Continue Watching', run: act(() => {
      removedFromContinueWatching.add(item.ratingKey);
      return server.removeFromContinueWatching(item.ratingKey);
    }) });
  }
  if (playable || item.type === 'show' || item.type === 'season') {
    state.push({ icon: icons.list, label: 'Add to playlist…', run: () => addToPlaylistMenu(item) });
  }
  if (admin && collectionTarget(item)) {
    const t = collectionTarget(item);
    state.push({ icon: icons.collection, label: t === item ? 'Add to collection…' : 'Add show to collection…', run: () => addToCollectionMenu(t, changed) });
    if (collection && !collection.smart) {
      state.push({ icon: icons.close, label: 'Remove from collection', run: act(() => server.removeFromCollection(collection.ratingKey, item.ratingKey)) });
    }
  }
  if (playlist && item.playlistItemID) {
    state.push({ icon: icons.close, label: 'Remove from playlist', run: act(() => server.removeFromPlaylist(playlist.ratingKey, item.playlistItemID)) });
  }
  if (item.type !== 'season') {
    state.push({ icon: icons.star, label: item.userRating ? 'Your rating' : 'Rate…', end: starIcons(item.userRating), run: () => rateMenu(item, act) });
  }
  if ((item.type === 'movie' || item.type === 'show' || item.type === 'artist' || item.type === 'album') && admin) { // changes the library for everyone
    state.push({ icon: icons.search, label: 'Fix match…', run: () => fixMatch(item, changed) });
  }
  // Its poster, background, and logo, for everyone: the admin only.
  if ((item.type === 'movie' || item.type === 'show' || item.type === 'season' || item.type === 'artist' || item.type === 'album') && admin) {
    const artLabel = item.type === 'album' ? 'Change album art…' : item.type === 'artist' ? 'Change artist photo…' : 'Change poster…';
    state.push({ icon: icons.film, label: artLabel, run: () => router.push(ArtworkScreen(item, 'poster', { onDone: changed })) });
    if (item.type !== 'season') {
      state.push({ icon: icons.film, label: 'Change background…', run: () => router.push(ArtworkScreen(item, 'background', { onDone: changed })) });
      if (item.type === 'movie' || item.type === 'show') {
        state.push({ icon: icons.film, label: 'Change logo…', run: () => router.push(ArtworkScreen(item, 'logo', { onDone: changed })) });
      }
    }
  }
  // Skipping for this show on this TV: its intro, credits and recaps, over Settings.
  if ((item.type === 'show' || item.type === 'season' || item.type === 'episode') && showKey(item)) {
    state.push({ icon: icons.forward, label: 'Skipping…', run: () => showSkipMenu(item) });
  }
  // A show's episode order (aired, DVD, absolute…), for everyone: the admin only.
  if (item.type === 'show' && admin) state.push({ icon: icons.list, label: 'Episode order…', run: () => episodeOrderMenu(item, changed) });
  // Deleting the files: the admin, with Settings → Account → Delete in the
  // item menu on (off by default), and only if the server allows it.
  if (admin && pref('allowDelete') && ['movie', 'episode', 'season', 'show'].indexOf(item.type) >= 0) {
    state.push({ icon: icons.close, label: 'Delete ' + item.type + '…', run: () => deleteMenu(item, { onPage, changed }) });
  }
  // Seerr: a show in the library can still be missing seasons, so it offers
  // Request…; a movie, season or episode that's here has nothing to ask for
  // (missing ones have their own menu, above).
  if (seerrEnabled() && item.type === 'show' && !isShared(item)) {
    state.push({ icon: icons.plusCircle, label: 'Request…', run: () => openRequest(item, onChange) });
  }
  // Open at once using the local watchlist cache so there's no jarring flip;
  // verify in the background and only relabel if the server disagrees.
  const id = discoverId(item);
  const what = item.type === 'episode' || item.type === 'season' ? 'show ' : '';
  let on = !!isWatchlistedCached(id);
  const wl = id && {
    icon: on ? icons.bookmarkFilled : icons.bookmark,
    label: (on ? 'Remove ' : 'Add ') + what + (on ? 'from Watchlist' : 'to Watchlist'),
    run: act(() => setWatchlisted(id, !on)),
  };
  if (wl) state.push(wl);
  const title = item.type === 'episode' ? item.grandparentTitle : item.title;
  const sub = item.type === 'episode' ? episodeLabel(item) + '  ' + episodeTitle(item) : item.type === 'season' ? item.title : item.year || '';
  showMenu({ title, subtitle: sub, items: nav.concat([null], state), focus, anchor, beside });
  if (wl) {
    onWatchlist(id).then(yes => {
      if (yes === on) return;
      on = yes;
      relabel(wl, (on ? 'Remove ' : 'Add ') + what + (on ? 'from Watchlist' : 'to Watchlist'), null, on ? icons.bookmarkFilled : icons.bookmark);
    }, () => {});
  }
}

// A show's Skipping…: each kind of marker ◀▶ (or OK) through As in Settings,
// Show a button, Skip automatically and Off, for this show only.
function showSkipMenu(item) {
  const show = item.type === 'show' ? item.title : item.type === 'season' ? item.parentTitle : item.grandparentTitle;
  const label = (name, type, setting) => {
    const own = ownSkip(item, type);
    return name + ':  ' + (own ? SKIP_LABELS[own] : 'As in Settings (' + SKIP_LABELS[pref(setting)] + ')');
  };
  const rows = SKIP_TYPES.map(([type, name, setting]) => {
    const row = { icon: icons.forward, label: label(name, type, setting), stay: true };
    row.adjust = dir => { stepSkip(item, type, dir); relabel(row, label(name, type, setting)); };
    row.run = () => row.adjust(1);
    return row;
  });
  showMenu({ title: 'Skipping', subtitle: (show || '') + '  ·  on this TV', items: rows, fit: true });
}

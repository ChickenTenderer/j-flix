// Poster / landscape tiles. A tile node is created once and re-filled as it is
// recycled; fill() only touches the DOM for fields that changed.
import { h, setText, show, setTransform, toggleClass } from '../util/dom.js';
import { load } from './images.js';
import { serverOf, isShared } from '../session.js';
import { serverColour, PEOPLE } from '../plex/shared.js';
import { airLabel } from '../plex/airing.js';
import { progress, episodeLabel, metaLine, releaseDate } from '../util/format.js';
import { check, dots, bookmarkFilled, stack as stackIcon, collection as collectionIcon, personPlaceholder, film as filmIcon, tv as tvIcon, music as musicIcon } from './icons.js';
import { pref, prefsVersion } from '../util/prefs.js';
import { W } from '../util/screen.js';

export const KINDS = {
  poster: { w: 220, h: 330 },
  wide: { w: 400, h: 225 },
  grid: { w: 216, h: 324 },
  episode: { w: 384, h: 216 },
  person: { w: 210, h: 210 },
  list: { w: W - 204, h: 150 }, // library list view: a small poster, then title, details and summary (clear of the A–Z rail)
  review: { w: 520, h: 236 },   // a text card: who, when, stars, the review
};
const LIST_POSTER = { w: 100, h: 150 };

// Settings → Home → Rows → Poster size: scales Home's poster and wide rows only.
// (Interface size still scales everything.) Keys match the setting's options.
const HOME_TILE_SCALE = { small: 0.8, medium: 1, large: 1.2 };
export function homeTileSize(kind) {
  const base = KINDS[kind];
  const scale = HOME_TILE_SCALE[pref('homeTileSize')] || 1;
  if (!base || scale === 1 || (kind !== 'poster' && kind !== 'wide')) return base;
  return { w: Math.round(base.w * scale), h: Math.round(base.h * scale) };
}

// size overrides the kind's (library grids size tiles to fit their column count).
export function createTile(kind, { caption = false, size = KINDS[kind] } = {}) {
  const el = h('div', 'tile tile-' + kind);
  const frame = h('div', 'tile-frame', el);
  // The picture's size: the whole tile, except in a list row.
  const pic = kind === 'list' ? LIST_POSTER : size;
  frame.style.width = pic.w + 'px';
  frame.style.height = pic.h + 'px';
  const img = h('img', 'tile-img', frame);
  // The placeholder's icon is a sibling under the title (.tile-ph), not a child of
  // it: setting the title would wipe a child. Persons and reviews have none.
  const phIcon = kind === 'person' || kind === 'review' ? null : h('div', 'tile-ph-icon', frame);
  const ph = h('div', 'tile-ph', frame);
  img.alt = '';
  const badges = h('div', 'tile-badges', frame);
  const badge = h('div', 'tile-badge', badges);
  const ep = h('div', 'tile-ep', frame);
  ep.style.display = 'none';
  const bar = h('div', 'tile-bar', frame);
  const fill = h('i', '', bar);
  if (kind === 'review') return reviewTile(el, frame, img, ph, badges, ep, bar, fill, size);
  let cap = null;
  let sub = null;
  let text = null;
  if (kind === 'list') {
    el.style.width = size.w + 'px';
    el.style.height = size.h + 'px';
    const body = h('div', 'tile-body', el);
    cap = h('div', 'tile-cap', body);
    sub = h('div', 'tile-sub', body);
    text = h('div', 'tile-text', body);
  } else if (caption) {
    cap = h('div', 'tile-cap', el);
    cap.style.width = size.w + 'px';
    sub = h('div', 'tile-sub', el);
    sub.style.width = size.w + 'px';
  }
  return { el, frame, img, ph, phIcon, badges, badge, ep, bar, fill, cap, sub, text, kind, size, pic, item: null, gen: -1 };
}

function artFor(item, kind) {
  if (kind === 'wide' || kind === 'episode') {
    if (item.type === 'episode') return item.thumb || item.art;
    return item.art || item.thumb;
  }
  if (item.type === 'episode') {
    // Settings → Library → Episode artwork.
    if (pref('episodeArt') === 'season') return item.parentThumb || item.grandparentThumb || item.thumb;
    return item.grandparentThumb || item.parentThumb || item.thumb;
  }
  if (item.type === 'season') return item.thumb || item.parentThumb;
  if (item.type === 'album') return item.thumb || item.parentThumb;
  if (item.type === 'track') return item.thumb || item.parentThumb || item.grandparentThumb;
  // A playlist's mosaic of its items, poster-shaped like a collection's.
  if (item.type === 'playlist' && !item.thumb && item.composite) return item.composite + (item.composite.indexOf('?') < 0 ? '?width=400&height=600' : '');
  return item.thumb;
}

function titleFor(item, kind) {
  if (item.type === 'episode' && kind !== 'episode') return item.grandparentTitle || item.title;
  if (item.type === 'episode') return episodeTitle(item);
  return item.title;
}

function subFor(item, kind) {
  if (item.sub != null) return item.sub; // e.g. a person's role, a credit's "role · year"
  if (item.type === 'episode') {
    return kind === 'episode' ? episodeLabel(item).replace(' · ', '') + '  ' + episodeTitle(item)
      : episodeLabel(item) + '  ' + episodeTitle(item);
  }
  if (item.type === 'season') return item.leafCount ? item.leafCount + ' episodes' : '';
  if (item.type === 'artist') return item.childCount ? item.childCount + (item.childCount === 1 ? ' album' : ' albums') : '';
  if (item.type === 'album') return [item.parentTitle, item.year].filter(Boolean).join('  ·  ');
  if (item.type === 'track') return [item.grandparentTitle, item.parentTitle].filter(Boolean).join('  ·  ');
  // A show: its seasons, or its episodes when it has just the one season.
  if (item.type === 'show') {
    if (item.childCount === 1 && item.leafCount) return item.leafCount + (item.leafCount === 1 ? ' episode' : ' episodes');
    return item.childCount ? item.childCount + (item.childCount === 1 ? ' season' : ' seasons') : '';
  }
  return item.year || '';
}

// "Aired 12 Mar 2024" for an episode that isn't in the library.
export function airDate(iso) {
  return iso ? 'Aired ' + releaseDate(iso) : '';
}

// Settings → Title pages → Hide spoilers: an episode not yet watched to
// the end (one partway in too: the rest is still to come), its summary hidden.
// A rewatch shows it. The player's controls go by the same rule.
export function spoiler(item) {
  return item.type === 'episode' && !item.viewCount && pref('hideSpoilers');
}

// ...and its own picture blurred too (Hide spoilers: Summaries and pictures).
export const spoilerPicture = item => !!item && spoiler(item) && pref('spoilerPictures');

// ...and its title "Episode 3" too (Hide spoilers: Summaries, pictures and titles).
// Also replace placeholder "TBA" titles with "Episode X".
const isTba = t => /^tba$/i.test(String(t || '').trim());
export const spoilerTitle = item => spoilerPicture(item) && pref('spoilerTitles');
export function episodeTitle(item, { ignoreSpoiler = false } = {}) {
  if (!item) return '';
  if ((!ignoreSpoiler && spoilerTitle(item)) || isTba(item.title)) return 'Episode ' + (item.index || '');
  return item.title || '';
}

// The server blurs it (no filter on the TV's GPU), about as strongly at any size.
export const spoilerBlur = width => ({ blur: Math.max(8, Math.round(width / 16)) });

// A review card: avatar (or Rotten Tomatoes' mark for a critic), name and
// date, stars, and the start of the text. item: { author, avatar, date,
// rating (0–10), text, spoilers, critic, fresh }.
function reviewTile(el, frame, img, ph, badge, ep, bar, fill, size) {
  [img, ph, badge, ep, bar].forEach(n => n.parentNode.removeChild(n));
  const head = h('div', 'review-head', frame);
  const face = h('img', 'review-face', head);
  face.alt = '';
  const who = h('div', 'review-who', head);
  const name = h('div', 'review-name', who);
  const when = h('div', 'review-when', who);
  const stars = h('div', 'review-stars', frame);
  const text = h('div', 'review-body', frame);
  const counts = h('div', 'review-counts', frame);
  return { el, frame, img: face, ph, badge, ep, bar, fill, cap: null, sub: null, text, kind: 'review', size, pic: size, item: null, gen: -1,
    review: { face, name, when, stars, text, counts } };
}

export function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const days = Math.floor((Date.now() - t) / 86400000);
  if (days < 1) return 'today';
  if (days < 30) return days + (days === 1 ? ' day ago' : ' days ago');
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function fillReview(tile, item) {
  const r = tile.review;
  if (!item) { setText(r.name, ''); setText(r.when, ''); setText(r.stars, ''); setText(r.text, ''); setText(r.counts, ''); load(r.face, ''); return; }
  load(r.face, item.critic ? 'img/ratings/' + (item.fresh === false ? 'rtRotten' : 'rtFresh') + '.png' : item.avatar || '');
  toggleClass(r.face, 'critic', !!item.critic);
  setText(r.name, item.author);
  setText(r.when, item.critic ? item.source || 'Rotten Tomatoes' : ago(item.date));
  const n = item.rating != null ? Math.round(item.rating) / 2 : null;
  setText(r.stars, n == null ? '' : '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '') + '☆'.repeat(5 - Math.ceil(n)));
  setText(r.text, item.spoilers ? 'Contains spoilers. OK to read it.' : item.text);
  toggleClass(r.text, 'spoilers', !!item.spoilers);
  // Plex's counts: comments and likes.
  setText(r.counts, [item.comments ? item.comments + (item.comments === 1 ? ' comment' : ' comments') : '', item.reactions ? '♥ ' + item.reactions : ''].filter(Boolean).join('   ·   '));
}

// A group of collections: its first four posters 2×2 (fewer repeat), as Plex
// draws a smart collection, with a folder in the corner; over the picture.
function mosaic(tile, item, server) {
  const paths = item.groupThumbs || [];
  if (!paths.length) { if (tile.mosaic) tile.mosaic.style.display = 'none'; return; }
  if (!tile.mosaic) {
    tile.mosaic = h('div', 'tile-mosaic', tile.frame);
    tile.mosaicImgs = [0, 1, 2, 3].map(() => { const i = h('img', '', tile.mosaic); i.alt = ''; return i; });
    h('div', 'tile-folder', tile.mosaic).innerHTML = collectionIcon;
    tile.frame.insertBefore(tile.mosaic, tile.badges);
  }
  tile.mosaic.style.display = '';
  const w = Math.round(tile.pic.w / 2), hh = Math.round(tile.pic.h / 2);
  tile.mosaicImgs.forEach((img, i) => { img.src = server ? server.image(paths[i % paths.length], w, hh) : ''; });
}

// Plex does not return viewedLeafCount on artist or album items (only
// viewCount, which counts total track plays). For artists/albums with
// viewCount > 0, check once whether every track has been played ('done'),
// some tracks have ('partial'), or none ('none'), cached per server + item.
const musicListened = new Map();
const musicPending = new Map();
const musicQueue = [];
let musicInFlight = 0;

export function clearArtistListened(ratingKey) {
  if (!ratingKey) { musicListened.clear(); return; }
  const suffix = ':' + ratingKey;
  for (const k of musicListened.keys()) {
    if (k.endsWith(suffix)) musicListened.delete(k);
  }
}

function pumpMusicQueue() {
  while (musicInFlight < 3 && musicQueue.length) {
    const job = musicQueue.shift();
    musicInFlight++;
    const path = '/library/metadata/' + job.ratingKey + (job.type === 'artist' ? '/allLeaves' : '/children');
    job.server.get(path, {
      excludeElements: 'Media', excludeFields: 'summary,tagline',
    }).then(mc => {
      const tracks = (mc.Metadata || []).filter(t => t.type === 'track');
      if (!tracks.length) return 'none';
      const played = tracks.filter(t => t.viewCount > 0).length;
      return played === tracks.length ? 'done' : played > 0 ? 'partial' : 'none';
    }, () => 'none').then(state => {
      musicInFlight--;
      musicListened.set(job.key, state);
      const cbs = musicPending.get(job.key);
      musicPending.delete(job.key);
      if (cbs) cbs.forEach(fn => fn(state));
      pumpMusicQueue();
    });
  }
}

function checkMusicListened(item, server, onDone) {
  const key = server.id + ':' + item.ratingKey;
  if (musicListened.has(key)) return musicListened.get(key);
  let cbs = musicPending.get(key);
  if (!cbs) {
    cbs = new Set();
    musicPending.set(key, cbs);
    musicQueue.push({ key, ratingKey: item.ratingKey, type: item.type, server });
    pumpMusicQueue();
  }
  cbs.add(onDone);
  return 'none';
}

function musicBadge(state) {
  return state === 'done' ? '✓' : state === 'partial' ? '…' : '';
}

function applyBadge(tile, badge) {
  show(tile.badge, !!badge);
  if (tile.badge._v !== badge) {
    tile.badge._v = badge;
    if (badge === '✓') tile.badge.innerHTML = check;
    else if (badge === '…') tile.badge.innerHTML = dots;
    else if (badge === 'wl') tile.badge.innerHTML = bookmarkFilled;
    else setText(tile.badge, badge);
  }
  toggleClass(tile.badge, 'done', badge === '✓' || badge === '…' || badge === 'wl');
  toggleClass(tile.badge, 'wl', badge === 'wl');
}

export function fillTile(tile, item) {
  const artVer = item && item.ratingKey ? serverOf(item).artworkVersion(item.ratingKey) : 0;
  // A settings change (prefsVersion) or artwork change on this item re-fills it.
  if (tile.item === item && tile.gen === prefsVersion() && tile.artVer === artVer) return;
  tile.item = item;
  tile.gen = prefsVersion();
  tile.artVer = artVer;
  if (tile.kind === 'review') { fillReview(tile, item); return; }
  if (!item || item.placeholder) {
    toggleClass(tile.el, 'tile-skeleton', !!(item && item.placeholder));
    toggleClass(tile.el, 'tile-missing', false);
    load(tile.img, '');
    if (tile.phIcon) { tile.phIcon._svg = ''; tile.phIcon.innerHTML = ''; }
    setText(tile.ph, '');
    show(tile.bar, false);
    show(tile.badge, false);
    if (tile.inLib) show(tile.inLib, false);
    show(tile.ep, false);
    if (tile.cap) { setText(tile.cap, ''); setText(tile.sub, ''); }
    if (tile.text) setText(tile.text, '');
    return;
  }
  toggleClass(tile.el, 'tile-skeleton', false);
  const kind = tile.kind;
  const server = serverOf(item);
  const path = artFor(item, kind);
  // The web layer is 1920x1080, so tile size is exactly the pixels we need.
  // An unwatched episode's own picture (not its show's poster) blurred.
  const blurred = !!path && path === item.thumb && spoilerPicture(item);
  const imgOpts = blurred ? spoilerBlur(tile.pic.w) : item.png ? { format: 'png' } : undefined;
  load(tile.img, server ? server.image(path, tile.pic.w, tile.pic.h, imgOpts) : '');
  if (kind === 'person') {
    const phSvg = personPlaceholder(item);
    if (tile.ph._svg !== phSvg) { tile.ph._svg = phSvg; tile.ph.innerHTML = phSvg; }
  } else {
    const phSvg = item.icon || (item.type === 'show' || item.type === 'season' || item.type === 'episode' ? tvIcon
      : item.type === 'artist' || item.type === 'album' || item.type === 'track' ? musicIcon : filmIcon);
    if (tile.phIcon && tile.phIcon._svg !== phSvg) { tile.phIcon._svg = phSvg; tile.phIcon.innerHTML = phSvg; }
    // An award's own icon fills the picture; its name is in the caption below.
    const emblem = !!item.icon && !!tile.cap;
    toggleClass(tile.el, 'tile-emblem', emblem);
    setText(tile.ph, emblem ? '' : titleFor(item, kind));
  }
  mosaic(tile, item, server);

  const p = progress(item);
  show(tile.bar, p > 0.01);
  if (p > 0.01) setTransform(tile.fill, 'scaleX(' + p.toFixed(3) + ')');

  // Not in the library (Discover's missing seasons and episodes): greyed,
  // "Missing" on the picture, no badges.
  // (Not aired yet: not greyed, it isn't missing anything.)
  toggleClass(tile.el, 'tile-missing', !!item.missing && !item.upcoming);

  // Unwatched episode count on shows/seasons, check on watched items,
  // bookmark on Explore titles that are on the Watchlist.
  let badge = '';
  // Settings → Library → Unwatched counts / Watched marks.
  if (item.missing) {
    badge = '';
  } else if (item.watchlisted) {
    badge = 'wl';
  } else if ((item.type === 'show' || item.type === 'season') && item.leafCount) {
    const left = item.leafCount - (item.viewedLeafCount || 0);
    if (left > 0) badge = pref('showUnwatchedCount') ? String(left) : '';
    else badge = pref('showWatched') ? '✓' : '';
  } else if (item.type === 'artist' || item.type === 'album') {
    if (item.leafCount && (item.viewedLeafCount || 0) >= item.leafCount) {
      badge = pref('showWatched') ? '✓' : '';
    } else if (item.viewCount && server && pref('showWatched')) {
      const state = checkMusicListened(item, server, st => {
        if (tile.item === item && pref('showWatched')) applyBadge(tile, musicBadge(st));
      });
      badge = musicBadge(state);
    }
  } else if (item.viewCount && !item.viewOffset && item.type !== 'show' && item.type !== 'playlist' && item.type !== 'collection') {
    // (A playlist's viewCount is how often it was played, not "all watched".)
    badge = pref('showWatched') ? '✓' : '';
  }
  applyBadge(tile, badge);

  // Explore titles that are already in your library.
  if (item.inLibrary && !tile.inLib) {
    tile.inLib = h('div', 'tile-inlib', tile.badges);
    tile.inLib.innerHTML = stackIcon;
    tile.badges.insertBefore(tile.inLib, tile.badge);
  }
  if (tile.inLib) show(tile.inLib, !!item.inLibrary);

  // From a server someone shared with you (or an Explore title found on one):
  // white people icon, top right (beside any badge), on a dark disc.
  const sharedSrv = isShared(item) ? serverOf(item) : (item.sharedServer || null);
  const showOwner = !!(pref('serverDot') && !item.missing && item.type !== 'person' && sharedSrv);
  if (showOwner && !tile.owner) {
    tile.owner = h('i', 'tile-owner', tile.badges);
    tile.owner.innerHTML = PEOPLE;
    tile.badges.insertBefore(tile.owner, tile.badges.firstChild);
  }
  if (tile.owner) show(tile.owner, showOwner);

  // "S1 · E2" on episode pictures (tiles with captions already say it there).
  // Home's airing rows: when it airs or aired, and a premiere or finale.
  const epText = item.airDate ? airLabel(item) : item.missing ? 'Missing' : item.type === 'episode' && !tile.cap && pref('showEpisodeNumber') ? episodeLabel(item) : '';
  show(tile.ep, !!epText);
  setText(tile.ep, epText);

  if (kind === 'list') {
    setText(tile.cap, titleFor(item, kind));
    setText(tile.sub, item.type === 'collection' ? (item.childCount || 0) + ' items'
      : item.sub != null ? [item.sub, metaLine(item)].filter(Boolean).join('\u00a0\u00a0\u00a0') : metaLine(item));
    setText(tile.text, spoiler(item) ? '' : item.summary || '');
  } else if (tile.cap) {
    setText(tile.cap, kind === 'episode' ? episodeTitle(item) : titleFor(item, kind));
    setText(tile.sub, kind === 'episode' && item.missing ? episodeLabel(item) + (item.originallyAvailableAt ? '  ·  ' + airDate(item.originallyAvailableAt) : '')
      : kind === 'episode' ? episodeLabel(item) + (item.duration ? '  ·  ' + Math.round(item.duration / 60000) + 'm' : '') : subFor(item, kind));
  }
}

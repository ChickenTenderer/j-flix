// Home: hero for the focused item, nav bar, and Plex's home hubs as rows.
// The last hub payload is cached so a cold start paints instantly.
import { h, setText, setTransform, toggleClass, fitText } from '../util/dom.js';
import { Row } from '../ui/row.js';
import { pickCarousel, notInterested } from '../ui/carousel.js';
import { addClock } from '../ui/clock.js';
import { showLogo } from '../ui/logo.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { stepDetails, stepLeft, DETAILS_H } from '../ui/stepinfo.js';
import { session, serverOf, isShared } from '../session.js';
import { sharedHubs, mergeHubs, onSharedChange, sharedSections, sectionLabel, serverDot } from '../plex/shared.js';
import { metaLine } from '../util/format.js';
import { spoiler, spoilerTitle } from '../ui/tile.js';
import { blurSummary } from '../ui/spoilertext.js';
import { renderRatings } from '../ui/ratings.js';
import { isFast } from '../input.js';
import * as store from '../util/store.js';
import { pref, shuffleShows, prefsVersion } from '../util/prefs.js';
import * as icons from '../ui/icons.js';
import { openItem, playItem, selectEpisode, openLibrary, openSearch, openSettings, openWatchlist, openExplore, openInsights, openHub, homeShuffle, itemMenu, removedFromContinueWatching, openShelf, openPlaylists, openAllCollections, openMergedLibrary } from '../nav.js';
import { shelves, barShelves, arrangeHubs, withShelfRows, shelvesVersion, slimHub } from '../util/shelves.js';
import { smartRows, EARLY } from '../plex/smartrows.js';
import { airingRows } from '../plex/airing.js';
import { homeRow as seerrRow, onRowChange as onSeerrRow, ROW_ID as SEERR_ROW } from '../plex/seerr.js';
import { arrangeNav, topBarVersion } from '../util/topbar.js';
import { error, log } from '../util/log.js';
import { onLibraryChange, onTitleChange } from '../plex/events.js';
import { isAdmin } from '../homeUsers.js';
import { publishPreview } from '../platform/preview.js';
import { showMenu } from '../ui/menu.js';

const ROWS_TOP = 600;
const NAV_PAD = 80; // wider than the 64px edge fade in app.css

export function heroArtPath(item) {
  if (item.type === 'episode' || item.type === 'season') return item.grandparentArt || item.art;
  return item.art;
}

export function clearLogo(item) {
  const img = (item.Image || []).find(i => i.type === 'clearLogo');
  return img ? img.url : '';
}

export function HomeScreen() {
  const el = h('div', 'screen home');
  const ambience = useAmbience();
  const hero = new HeroArt(el, 'hero-art home-art');

  const top = h('header', 'topbar', el);
  const brand = h('div', 'brand', top);
  const brandText = h('div', 'brand-text', brand);
  const brandMark = h('div', 'brand-wordmark', brandText);
  h('span', 'brand-j', brandMark).textContent = 'J';
  brandMark.append('-FLIX');
  // The nav is a clip with a sliding track, so any number of libraries fits.
  const navEl = h('nav', 'nav', top);
  const navTrack = h('div', 'nav-track', navEl);
  const clock = addClock(top);

  const info = h('div', 'hero-info', el);
  const heroEyebrow = h('div', 'hero-eyebrow', info); // the carousel's theme, while it has focus
  const heroLogo = h('img', 'hero-logo', info);
  const heroTitle = h('h1', 'hero-title', info);
  const heroMetaRow = h('div', 'hero-meta', info);
  const heroMeta = h('span', '', heroMetaRow);
  const heroRatings = h('span', 'ratings', heroMetaRow);
  const heroSummaryWrap = h('div', 'summary-wrap', info);
  const heroSummary = h('p', 'hero-summary', heroSummaryWrap);
  // Featured carousel (Settings → Home): a Play button and page dots under the
  // summary, shown only while focus is on the hero.
  const heroPlay = h('div', 'hero-play', info);
  heroPlay.innerHTML = icons.play;
  const heroPlayLabel = h('span', '', heroPlay);
  const heroDots = h('div', 'hero-dots', info);

  // The whole screen: rows above the focused one go on up past its details
  // and off the top (ui/stepinfo.js), not cut off under them.
  const rowsClip = h('div', 'home-rows', el);
  const track = h('div', 'rows-track', rowsClip);
  const empty = h('div', 'home-empty', el);

  let rows = [];
  let offsets = [];
  let rowIndex = 0;
  let zone = pref('heroCarousel') ? 'hero' : 'rows';
  let featured = [];
  let featuredLabel = '';    // e.g. Theme of the day's "Thriller night"
  let featuredPending = false; // a server pick on its way: the hero waits for it
  let homeSections = [];
  // The shared servers' libraries: in a menu under the top bar's library of
  // the same kind (Movies ▾), or a top bar entry of their own when you have
  // no library of that kind.
  let extraSections = [];
  let dead = false;
  const unwatchSeerr = onSeerrRow(() => { if (!dead) load(); }); // the Requests row came in or changed
  let slide = 0;
  let slideTimer = 0;
  let builtWith = prefsVersion();
  let carouselWas = pref('heroCarousel');
  let navItems = [];
  let navIndex = 0;
  let navScroll = 0;
  let loadedAt = 0;
  let lastShared = null; // the shared servers' rows at the last load
  let visible = true; // this screen is on top (not behind another screen or playback)
  let heroTimer = 0;
  let artTimer = 0;
  let reportedPaint = false;

  let builtShelves = shelvesVersion();
  let hasPlaylists = !!store.get('hasPlaylists:' + ((session.user && session.user.uuid) || ''));
  // Libraries with collections (a Collections entry when there are any).
  let collectionSections = store.get('collectionSections:' + ((session.user && session.user.uuid) || ''), []);

  // This user's pinned shelves (collections, playlists) sit with the
  // libraries as long as the bar has room before the clock; the rest (or
  // all, on a big interface size) go into a Shelves entry with a list.
  let inlineShelves = Infinity;
  let builtTopBar = -1;
  let navFitted = false;

  function buildNav(sections) {
    homeSections = sections; // the carousel's random picks come from these
    const all = barShelves();
    // Settings → Home → Shelves in the top bar: as many as fit, or all in the list.
    const inline = pref('shelvesInBar') === 'list' ? [] : all.slice(0, inlineShelves);
    navTrack.innerHTML = '';
    // Settings → Home → Top bar: this user's order; Home stays first. The
    // shelves are one block, opened up here into names and the Shelves list.
    const extra = session.shared.length ? extraSections : [];
    const firstOfKind = {};
    const entries = sections.map(s => {
      const also = firstOfKind[s.type] ? [] : extra.filter(x => x.type === s.type);
      firstOfKind[s.type] = true;
      return { navId: 'section:' + s.key, items: [{ label: s.title, id: 'section', section: s, also }] };
    }).concat(extra.filter(x => !sections.some(s => s.type === x.type))
      .map(x => ({ navId: 'section:' + x.$srv + ':' + x.key, items: [{ label: sectionLabel(x), id: 'section', section: x, also: [] }] })))
      .concat(all.length ? [{ navId: 'shelves', items: inline.map(sh => ({ label: sh.title, id: 'shelf', shelf: sh }))
        .concat(all.length > inline.length ? [{ label: 'Pinned', id: 'shelves' }] : []) }] : [])
      .concat([{ navId: 'explore', items: [{ label: 'Explore', id: 'explore', icon: icons.compass }] }])
      .concat([{ navId: 'watchlist', items: [{ label: 'Watchlist', id: 'watchlist', icon: icons.bookmark }] }])
      .concat(collectionSections.length ? [{ navId: 'collections', items: [{ label: 'Collections', id: 'collections', icon: icons.collection }] }] : [])
      .concat(hasPlaylists ? [{ navId: 'playlists', items: [{ label: 'Playlists', id: 'playlists', icon: icons.list }] }] : [])
      .concat(sections.some(s => s.type === 'movie' || s.type === 'show') ? [{ navId: 'shuffle', items: [{ label: 'Shuffle', id: 'shuffle', icon: icons.shuffle }] }] : [])
      // The watch history is the server owner's to read.
      .concat(isAdmin() ? [{ navId: 'insights', items: [{ label: 'Insights', id: 'insights', icon: icons.insights }] }] : [])
      .concat([{ navId: 'search', items: [{ label: 'Search', id: 'search', icon: icons.search }] },
        { navId: 'settings', items: [{ label: 'Settings', id: 'settings', icon: icons.gear }] }]);
    navItems = [{ label: 'Home', id: 'home' }].concat([].concat.apply([], arrangeNav(entries).map(e => e.items)));
    builtTopBar = topBarVersion();
    navIndex = Math.min(navIndex, navItems.length - 1);
    navItems.forEach((n, i) => {
      // A line between names and icons, wherever one turns into the other, and
      // around the pinned ones, so they don't read as libraries.
      const pinned = x => x.id === 'shelf' || x.id === 'shelves';
      if (i > 0 && (!!n.icon !== !!navItems[i - 1].icon || pinned(n) !== pinned(navItems[i - 1]))) h('i', 'nav-sep', navTrack);
      n.el = h('div', 'nav-item' + (n.icon ? ' nav-icon' : '') + (n.id === 'shelf' ? ' nav-shelf' : ''), navTrack);
      if (n.icon) n.el.innerHTML = n.icon;
      else h('span', '', n.el).textContent = n.label + (n.id === 'shelves' || (n.also && n.also.length) ? '  ▾' : '');
    });
    fitNav();
    renderNav();
  }

  // Fewer shelves in the bar until it fits (measured, so the interface size
  // and the names' widths count). Libraries alone that don't fit scroll as before.
  function fitNav() {
    const room = navEl.clientWidth;
    if (!room) { navFitted = false; return; } // hidden: try again when shown
    navFitted = true;
    const count = navItems.filter(n => n.id === 'shelf').length;
    if (navTrack.offsetWidth > room && count > 0) {
      inlineShelves = count - 1;
      buildNav(homeSections);
    }
  }

  function refitNav() {
    inlineShelves = Infinity;
    buildNav(homeSections);
  }

  // Slide the track just enough to keep the focused item clear of the edge fades.
  function scrollNav() {
    const room = navEl.clientWidth;
    if (!room) return; // hidden screen: nothing to measure
    const max = Math.max(0, navTrack.offsetWidth - room);
    const n = navItems[navIndex];
    if (zone === 'nav' && n) {
      const left = n.el.offsetLeft;
      const right = left + n.el.offsetWidth;
      if (left - NAV_PAD < navScroll) navScroll = left - NAV_PAD;
      else if (right + NAV_PAD > navScroll + room) navScroll = right + NAV_PAD - room;
    }
    navScroll = Math.round(Math.max(0, Math.min(max, navScroll)));
    setTransform(navTrack, 'translateX(' + (-navScroll) + 'px)');
    toggleClass(navEl, 'more-left', navScroll > 0);
    toggleClass(navEl, 'more-right', navScroll < max - 1);
  }

  function renderNav() {
    scrollNav(); // measure before the class writes below dirty the style
    navItems.forEach((n, i) => {
      toggleClass(n.el, 'focus', zone === 'nav' && i === navIndex);
      toggleClass(n.el, 'current', n.id === 'home');
    });
    toggleClass(el, 'in-nav', zone === 'nav');
  }

  let heroItem = null; // what the hero shows now (late answers check it)
  function showHero(item) {
    if (!item) return;
    heroItem = item;
    const logoPath = clearLogo(item);
    const server = serverOf(item);
    // An episode's clearLogo is its show's (Plex hands it over with the episode).
    showLogo(heroLogo, heroTitle, logoPath ? server.image(logoPath, 640, 200, { format: 'png' }) : '',
      item.type === 'episode' ? item.grandparentTitle : item.title, () => fitText(heroTitle, 64, 40));
    // Under the show's logo: which episode, or which season (with its episode count).
    // (A hidden title: the line already says S2 · E5.)
    const which = item.type === 'episode' ? (spoilerTitle(item) ? '' : item.title || '')
      : item.type === 'season' ? item.title + (item.leafCount ? '  ·  ' + item.leafCount + (item.leafCount === 1 ? ' episode' : ' episodes') : '') : '';
    const rest = metaLine(item, { score: false });
    setText(heroMeta, which && rest ? which + '  ·  ' + rest : which || rest);
    renderRatings(heroRatings, item);
    setText(heroSummary, item.summary || '');
    // A season without a summary of its own gets its show's.
    if (item.type === 'season' && !item.summary) {
      server.seasonSummary(item).then(text => { if (heroItem === item) setText(heroSummary, text); });
    }
    blurSummary(heroSummaryWrap, heroSummary, spoiler(item) && !!item.summary); // blurred; the episode page can reveal it
    // The backdrop and colours once the rows have landed (a step between
    // rows: ui/stepinfo.js).
    clearTimeout(artTimer);
    const stepping = stepLeft();
    if (stepping) hero.set(''); // the old picture goes as the rows move; the colour stays
    const url = server.image(heroArtPath(item), 1344, 756);
    if (stepping) new Image().src = url; // fetched while the rows move, ready when they land
    artTimer = setTimeout(() => {
      ambience.set(item.UltraBlurColors);
      hero.set(url);
    }, Math.max(isFast() ? 350 : 120, stepping));
    hero.playTrailer(visible && zone === 'rows' ? item : null);
  }

  function onFocusItem(item) {
    if (zone === 'hero') return; // the carousel owns the hero
    clearTimeout(heroTimer);
    // Defer hero text/logo/spoiler updates so the focus transition commits on
    // frame 0 with no synchronous layout work blocking it.
    heroTimer = setTimeout(() => showHero(item), isFast() ? 160 : 60);
  }

  function setFeatured(r) {
    // Keep the slide on the same item across refreshes when it's still featured.
    const was = featured[slide] && featured[slide].ratingKey;
    featured = r.items;
    featuredLabel = r.label || '';
    slide = Math.max(0, featured.findIndex(m => m.ratingKey === was));
  }

  function showSlide() {
    const item = featured[slide];
    setText(heroEyebrow, item ? featuredLabel : '');
    if (!item) return;
    showHero(item);
    setText(heroPlayLabel, item.viewOffset ? 'Resume' : item.type === 'show' || item.type === 'season' ? 'Play next' : 'Play');
    heroDots.innerHTML = '';
    featured.forEach((_, i) => h('i', i === slide ? 'on' : '', heroDots));
  }

  function moveSlide(dir) {
    if (!featured.length) return;
    slide = (slide + dir + featured.length) % featured.length;
    showSlide();
    armSlides(); // a manual move restarts the wait
  }

  // Rotates only while the hero has focus and Home is what's on screen.
  function armSlides() {
    clearInterval(slideTimer);
    slideTimer = 0;
    if (zone !== 'hero' || !visible || featured.length < 2) return;
    slideTimer = setInterval(() => { if (!document.hidden && !isFast()) moveSlide(1); }, 8000);
  }

  function setZone(z) {
    zone = z;
    if (zone !== 'rows') hero.stopTrailer(); // the carousel turns its slides over
    toggleClass(el, 'in-hero', zone === 'hero');
    renderNav();
    renderRows();
    if (zone === 'hero') showSlide();
    else if (zone === 'rows' && rows[rowIndex]) showHero(rows[rowIndex].shown());
    armSlides();
  }

  const heroOn = () => pref('heroCarousel') && (featured.length > 0 || featuredPending);

  function layoutRows() {
    offsets = [];
    let y = 0;
    rows.forEach(r => {
      offsets.push(y);
      y += r.height;
    });
  }

  // Rows above the focused one stand the details' height higher; the track
  // puts the focused row at ROWS_TOP.
  function renderRows() {
    rows.forEach((r, i) => {
      r.setActive(zone === 'rows' && i === rowIndex);
      toggleClass(r.el, 'above', i < rowIndex);
      toggleClass(r.el, 'row-far', Math.abs(i - rowIndex) > 2);
      setTransform(r.el, 'translateY(' + ((offsets[i] || 0) - (i < rowIndex ? DETAILS_H : 0)) + 'px)');
    });
    setTransform(track, 'translateY(' + (ROWS_TOP - (offsets[rowIndex] || 0)) + 'px)');
  }

  let hideWatched = pref('hideWatched') !== 'off';
  const watched = m => (m.type === 'show' || m.type === 'season' ? m.leafCount && m.viewedLeafCount >= m.leafCount : m.viewCount && !m.viewOffset);

  function setHubs(all) {
    // Drop what was just removed from Continue Watching; forget it once the
    // server stops listing it.
    const removed = removedFromContinueWatching;
    const listed = new Set();
    const hubs = all.map(hb => {
      if (!/continue|ondeck/i.test(hb.hubIdentifier) || !removed.size) return hb;
      (hb.Metadata || []).forEach(m => listed.add(m.ratingKey));
      return Object.assign({}, hb, { Metadata: (hb.Metadata || []).filter(m => !removed.has(m.ratingKey)) });
    }).map(hb => {
      // Settings → Hide watched on Home (Continue Watching stays as it is).
      if (!hideWatched || /continue|ondeck/i.test(hb.hubIdentifier)) return hb;
      return Object.assign({}, hb, { Metadata: (hb.Metadata || []).filter(m => !watched(m)) });
    }).filter(hb => hb.Metadata && hb.Metadata.length);
    removed.forEach(k => { if (!listed.has(k)) removed.delete(k); });
    // Settings → Library → Episode artwork: Thumbnails turns rows of episodes
    // into wide rows of their own pictures, with captions.
    const thumbs = pref('episodeArt') === 'thumb';
    const kindFor = hb => (thumbs && hb.Metadata.filter(m => m.type === 'episode').length * 2 >= hb.Metadata.length ? 'wide' : 'poster');
    const sameShape = hubs.length === rows.length && builtWith === prefsVersion()
      && hubs.every((hb, i) => rows[i].hubId === hb.hubIdentifier && rows[i].kind === kindFor(hb) && !!rows[i].more === !!(hb.more && hb.key));
    const focusedKey = rows[rowIndex] && rows[rowIndex].current() && rows[rowIndex].current().ratingKey;
    if (sameShape) {
      hubs.forEach((hb, i) => rows[i].setItems(hb.Metadata, i === rowIndex ? focusedKey : null));
    } else {
      track.innerHTML = '';
      rows = hubs.map(hb => {
        const resumable = /continue|ondeck/i.test(hb.hubIdentifier);
        // Settings → Continue Watching: OK can resume instead of opening the page.
        // Settings → Home → Episode: OK can play instead of opening the page.
        const select = item => {
          if (resumable && pref('continueWatching') === 'play') playItem(item, { offset: item.viewOffset || 0 });
          else if (!resumable && item.type === 'episode') selectEpisode(item);
          else openItem(item);
        };
        const kind = kindFor(hb);
        const menu = item => itemMenu(item, { continueWatching: resumable, onChange: load });
        // Plex says there's more than the row holds: a View all tile at the end.
        const more = hb.more && hb.key
          ? { onSelect: () => openHub({ title: hb.title, key: hb.key, $srv: hb.$srv }, { select, menu, play: item => playItem(item) }) }
          : null;
        const row = new Row({
          // Posters by default, Continue Watching included (an episode shows its
          // show's poster, with the progress bar).
          title: hb.title, kind, caption: kind === 'wide', items: hb.Metadata,
          onFocus: onFocusItem, onSelect: select, more,
        });
        row.hubId = hb.hubIdentifier;
        track.appendChild(row.el);
        return row;
      });
      builtWith = prefsVersion();
      rowIndex = Math.min(rowIndex, Math.max(0, rows.length - 1));
      layoutRows();
    }
    // Settings → Home → Carousel shows. A pick from the server arrives later.
    const pick = pickCarousel(pref('carouselSource'), { hubs, sections: homeSections, server: session.server }, r => {
      if (dead) return;
      featuredPending = false;
      setFeatured(r);
      if (zone === 'hero') { if (heroOn()) showSlide(); else setZone(rows.length ? 'rows' : 'nav'); }
      armSlides();
    });
    featuredPending = !pick;
    if (pick) setFeatured(pick);
    if (zone === 'hero' && !heroOn()) zone = 'rows';
    setText(empty, rows.length ? '' : 'Nothing here yet. Add some media to your Plex server.');
    setZone(zone);
    if (!reportedPaint && rows.length) {
      reportedPaint = true;
      log('home rows ready at ' + Math.round(performance.now()) + 'ms after page start');
    }
    return hubs;
  }

  let loads = 0; // the latest load(): an older one finishing late draws nothing
  async function load() {
    const server = session.server, mine = ++loads;
    loadedAt = Date.now();
    // Shared servers' rows, asked at the same time; slow ones are put in later.
    let others = null;
    const sharedAsked = session.shared.length ? sharedHubs().then(o => { others = o; lastShared = o; return o; }) : null;
    if (session.shared.length) {
      sharedSections().then(list => {
        if (dead) return;
        const changed = list.map(x => x.$srv + x.key).join() !== extraSections.map(x => x.$srv + x.key).join();
        extraSections = list;
        store.set('homeSharedSections', list.length ? list : undefined);
        if (changed) buildNav(homeSections);
      });
    } else if (extraSections.length) {
      extraSections = [];
      store.set('homeSharedSections', undefined);
    }
    try {
      const [sections, hubs, lists, shelfHubs] = await Promise.all([
        server.sections(), server.hubs(), server.playlists().catch(() => null), loadShelfHubs(server),
      ]);
      builtShelves = shelvesVersion();
      const me = (session.user && session.user.uuid) || '';
      if (lists) {
        hasPlaylists = lists.length > 0;
        store.set('hasPlaylists:' + me, hasPlaylists || undefined);
      }
      // Which libraries have collections: a count each (no items fetched).
      const counts = await Promise.all(sections.map(s => server.collections(s.key, 0, 0).then(r => r.total || 0, () => 0)));
      collectionSections = sections.filter((s, i) => counts[i] > 0).map(s => ({ key: s.key, title: s.title, type: s.type }));
      store.set('collectionSections:' + me, collectionSections.length ? collectionSections : undefined);
      buildNav(sections);
      // Settings → Home → Rows: this user's order and hidden rows.
      // J-FLIX's own rows (Settings → Home → J-FLIX rows): Top 10 and Because
      // you watched after Continue Watching and the pinned rows, the moods and
      // film series at the end. Made in the background; Home loads again then.
      const smart = smartRows(server, sections, () => { if (!dead) load(); });
      // Recently aired and Airing soon (Settings → Home → Airing rows) come first of them.
      const airing = airingRows(server, sections, () => { if (!dead) load(); });
      const early = airing.concat(smart.filter(hb => EARLY.indexOf(hb.hubIdentifier) >= 0));
      const late = smart.filter(hb => EARLY.indexOf(hb.hubIdentifier) < 0);
      // Seerr's Requests row (Settings → Library → Requests) goes with them.
      const requests = seerrRow();
      const show = list => {
        const shown = setHubs(arrangeHubs(withShelfRows(mergeHubs(hubs, list || []), shelfHubs.concat(early, requests ? [requests] : [])).concat(late)));
        const plain = shown.filter(hb => hb.hubIdentifier !== SEERR_ROW); // not cached: its tiles aren't Plex's
        // The TV's home bar opens titles on your own server only.
        publishPreview(server, plain.map(hb => Object.assign({}, hb, { Metadata: hb.Metadata.filter(m => serverOf(m) === server && !m.missing) })).filter(hb => hb.Metadata.length));
        store.set('homeCache', { server: server.id, sections, hubs: plain.map(slimHub) });
      };
      // Theirs not here yet: the last ones meanwhile, so Home keeps its rows
      // (rows that came and went made it rebuild twice, jumping focus).
      if (mine !== loads) return;
      show(others || (sharedAsked ? lastShared : null));
      if (sharedAsked && !others) sharedAsked.then(list => { if (!dead && mine === loads && (list.length || lastShared)) show(list); });
    } catch (e) {
      error('home load failed', e);
      if (!rows.length) setText(empty, 'Couldn\'t load from ' + server.name + '. Press OK to retry.');
    }
  }

  // The Home-row shelves' items, as hubs.
  function loadShelfHubs(server) {
    return Promise.all(shelves().filter(sh => sh.onHome).map(async sh => {
      const key = sh.kind === 'playlist' ? '/playlists/' + sh.ratingKey + '/items' : '/library/collections/' + sh.ratingKey + '/children';
      try {
        const { items, total } = await server.page(key, 0, 24, { full: true }); // the hero shows their summaries
        return { hubIdentifier: 'shelf:' + sh.ratingKey, title: sh.title, type: 'mixed', key, more: total > items.length, size: items.length, Metadata: items };
      } catch (e) {
        error('shelf row failed', sh.title, e);
        return null;
      }
    })).then(list => list.filter(Boolean));
  }

  const cached = store.get('homeCache');
  extraSections = store.get('homeSharedSections') || [];
  if (cached && session.server && cached.server === session.server.id) {
    buildNav(cached.sections || []);
    setHubs(cached.hubs || []);
  } else {
    buildNav([]);
  }
  // New media shows up without leaving the screen: refresh now and then while
  // Home is on top (Settings → Home → Auto-refresh), and when the TV wakes.
  const refreshTimer = setInterval(() => {
    const mins = pref('homeRefresh');
    if (!mins || !visible || document.hidden) return;
    if (Date.now() - loadedAt >= mins * 60000) load();
  }, 15000);
  const onWake = () => { if (!document.hidden && visible && Date.now() - loadedAt > 20000) load(); };
  document.addEventListener('visibilitychange', onWake);
  // The server says a scan finished: refresh now (or when we're next shown).
  const unwatch = onLibraryChange(() => { if (visible) load(); else loadedAt = 0; });
  // A shared server was turned on or off, or reached at last.
  const unwatchShared = onSharedChange(() => { if (visible) load(); else loadedAt = 0; });
  // A title on Home changed on the server (new artwork, edited details).
  const onHome = id => rows.some(r => r.items.some(m => m && (String(m.ratingKey) === id || String(m.grandparentRatingKey) === id || String(m.parentRatingKey) === id)));
  const unwatchTitles = onTitleChange(ids => {
    if (![...ids].some(onHome)) return;
    if (visible) load(); else loadedAt = 0;
  });
  // Inter swaps in after first paint and changes the label widths.
  if (document.fonts) document.fonts.ready.then(refitNav);
  load();

  function activateNav(n) {
    if (n.id === 'section' && n.also && n.also.length) libraryMenu(n);
    else if (n.id === 'section') openLibrary(n.section);
    else if (n.id === 'shelf') openShelf(n.shelf);
    else if (n.id === 'shelves') {
      showMenu({ title: 'Pinned', anchor: n.el, oneLine: true, items: barShelves().map(sh => ({
        icon: sh.kind === 'playlist' ? icons.list : icons.collection, label: sh.title, run: () => openShelf(sh),
      })) });
    }
    else if (n.id === 'playlists') openPlaylists();
    else if (n.id === 'collections') openAllCollections(collectionSections);
    else if (n.id === 'shuffle') homeShuffle(navItems.filter(x => x.section && (x.section.type === 'movie' || x.section.type === 'show')).map(x => x.section));
    else if (n.id === 'watchlist') openWatchlist();
    else if (n.id === 'explore') openExplore();
    else if (n.id === 'insights') openInsights();
    else if (n.id === 'search') openSearch();
    else if (n.id === 'settings') openSettings();
  }

  // Movies ▾: every movie library at once, or one of them (yours, then the
  // shared ones, named with their owner).
  function libraryMenu(n) {
    const type = n.section.type;
    const own = homeSections.filter(s => s.type === type);
    const libs = own.concat(n.also);
    const all = type === 'show' ? 'All TV shows' : 'All movies';
    showMenu({ title: n.label, anchor: n.el, oneLine: true, items: [
      { icon: type === 'show' ? icons.tv : icons.film, label: all, run: () => openMergedLibrary(all, libs) },
      null,
    ].concat(libs.map(s => ({ end: isShared(s) ? serverDot(serverOf(s)) : undefined, label: sectionLabel(s), run: () => openLibrary(s) }))) });
  }

  return {
    el,
    name: 'home',
    destroy() { dead = true; unwatchSeerr(); clock.stop(); clearInterval(refreshTimer); clearInterval(slideTimer); document.removeEventListener('visibilitychange', onWake); unwatch(); unwatchShared(); unwatchTitles(); hero.destroy(); },
    onHide() { visible = false; armSlides(); hero.stopTrailer(); },
    onShow() {
      visible = true;
      ambience.restore();
      if (hideWatched !== (pref('hideWatched') !== 'off')) { hideWatched = pref('hideWatched') !== 'off'; load(); }
      toggleClass(top, 'no-brand', !pref('homeLogo'));
      if (!navFitted || builtShelves !== shelvesVersion() || builtTopBar !== topBarVersion()) refitNav();
      renderNav(); // widths can't be measured while the screen was hidden
      if (builtWith !== prefsVersion()) {
        // Settings changed tile looks or the carousel: rebuild from the last data.
        const c = store.get('homeCache');
        if (c && c.hubs) setHubs(c.hubs);
      }
      // The carousel just turned on in Settings: show it now, not after the
      // next move (from the rows it takes over; from the top bar the hero
      // shows its slide, and ▼ goes into it).
      const turnedOn = pref('heroCarousel') && !carouselWas;
      carouselWas = pref('heroCarousel');
      if (zone === 'hero' && !heroOn()) setZone('rows');
      else if (turnedOn && heroOn()) { if (zone === 'rows') setZone('hero'); else showSlide(); }
      else armSlides();
      if (zone === 'rows' && rows[rowIndex]) hero.playTrailer(rows[rowIndex].shown());
      // Coming back from playback: progress and Continue Watching changed.
      if (Date.now() - loadedAt > 5000 || builtShelves !== shelvesVersion()) load();
    },
    onKey(action) {
      if (zone === 'nav') {
        if (action === 'left') { navIndex = Math.max(0, navIndex - 1); renderNav(); return true; }
        if (action === 'right') { navIndex = Math.min(navItems.length - 1, navIndex + 1); renderNav(); return true; }
        if (action === 'down' && heroOn()) { setZone('hero'); return true; }
        if (action === 'down' && rows.length) { setZone('rows'); return true; }
        if (action === 'enter') { activateNav(navItems[navIndex]); return true; }
        if (action === 'back') return false;
        return true;
      }
      if (zone === 'hero') {
        const item = featured[slide];
        switch (action) {
          case 'left': moveSlide(-1); return true;
          case 'right': moveSlide(1); return true;
          case 'up': setZone('nav'); return true;
          case 'down': if (rows.length) setZone('rows'); return true;
          case 'enter': case 'play': case 'playpause': if (item) playItem(item, { offset: item.viewOffset || 0 }); return true;
          case 'info': if (item) openItem(item); return true;
          // Hold OK: the item's menu, with Not interested first (out of the carousel for good).
          case 'menu': if (item) itemMenu(item, { onChange: load, extra: [{ icon: icons.close, label: 'Not interested', run: () => { notInterested(item); load(); } }] }); return true;
        }
        return false;
      }
      const row = rows[rowIndex];
      if (!row) {
        if (action === 'up') { zone = 'nav'; renderNav(); return true; }
        if (action === 'enter') { load(); return true; }
        return false;
      }
      switch (action) {
        case 'left': row.move(-1); return true;
        case 'right': row.move(1); return true;
        case 'up':
          if (rowIndex === 0) { setZone(heroOn() ? 'hero' : 'nav'); return true; }
          // The old details tuck down behind their row; the new come down with theirs.
          stepDetails(info, rows[rowIndex - 1].height, -(rows[rowIndex - 1].height + DETAILS_H));
          rowIndex--; renderRows(); onFocusItem(rows[rowIndex].shown()); return true;
        case 'down':
          if (rowIndex < rows.length - 1) { stepDetails(info, -(row.height + DETAILS_H), row.height); rowIndex++; renderRows(); onFocusItem(rows[rowIndex].shown()); }
          return true;
        case 'enter': row.select(); return true;
        case 'play': case 'playpause': if (row.current()) playItem(row.current()); return true;
        case 'menu': if (row.current()) itemMenu(row.current(), { continueWatching: /continue|ondeck/i.test(row.hubId), onChange: load }); return true;
        case 'back':
          // Back from deep in the rows returns to the top first.
          if (rowIndex > 0 || row.index > 0) {
            rowIndex = 0; rows.forEach(r => r.focusIndex(0)); renderRows(); onFocusItem(rows[0].shown());
            return true;
          }
          if (heroOn()) { setZone('hero'); return true; }
          return false;
      }
      return false;
    },
  };
}

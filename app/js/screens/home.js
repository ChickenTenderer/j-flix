// Home: hero for the focused item, nav bar, and Plex's home hubs as rows.
// The last hub payload is cached so a cold start paints instantly.
import { h, setText, setSummary, setTransform, toggleClass, fitText } from '../util/dom.js';
import { Row } from '../ui/row.js';
import { pickCarousel, notInterested } from '../ui/carousel.js';
import { showLogo } from '../ui/logo.js';
import { prefetch, busy } from '../ui/images.js';
import { loadDetails } from '../plex/discover.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { stepDetails, stepLeft, focusSettle, DETAILS_H } from '../ui/stepinfo.js';
import { checkWhatsNew, maybeShowThankYou } from '../ui/support.js';
import { session, serverOf } from '../session.js';
import { sharedHubs, mergeHubs, onSharedChange, sharedSections } from '../plex/shared.js';
import { metaLine } from '../util/format.js';
import { spoiler, spoilerTitle, episodeTitle, homeTileSize } from '../ui/tile.js';
import { blurSummary } from '../ui/spoilertext.js';
import { renderRatings } from '../ui/ratings.js';
import { isFast } from '../input.js';
import * as store from '../util/store.js';
import { pref, shuffleShows, prefsVersion } from '../util/prefs.js';
import * as icons from '../ui/icons.js';
import * as router from '../router.js';
import { openItem, playItem, selectEpisode, openHub, itemMenu, removedFromContinueWatching } from '../nav.js';
import { shelves, arrangeHubs, withShelfRows, shelvesVersion, slimHub } from '../util/shelves.js';
import { smartRows, EARLY } from '../plex/smartrows.js';
import { airingRows } from '../plex/airing.js';
import { homeRow as seerrRow, onRowChange as onSeerrRow, ROW_ID as SEERR_ROW } from '../plex/seerr.js';
import { error, log } from '../util/log.js';
import { onLibraryChange, onTitleChange } from '../plex/events.js';
import { publishPreview } from '../platform/preview.js';
import { TopNav } from '../ui/topnav.js';
import { showMenu } from '../ui/menu.js';

const ROWS_TOP = 586; // moves with .home .hero-info in app.css, so hero and rows keep their gaps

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

  const bar = TopNav(el, { current: 'home' });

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
  const heroPlayIcon = h('span', '', heroPlay);
  heroPlayIcon.innerHTML = icons.play;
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
  // The first rows paint at once (their posters first). The rest are held until
  // those posters have loaded, or HOLD_MS has passed, then paint one row at a time.
  const FIRST_ROWS = 2;
  const HOLD_MS = 1500;
  let releaseTimer = 0;
  let holdSince = 0;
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
  let sharedHomeWas = pref('sharedOnHome');
  let loadedAt = 0;
  let lastShared = null; // the shared servers' rows at the last load
  let visible = true; // this screen is on top (not behind another screen or playback)
  let heroTimer = 0;
  let artTimer = 0;
  let warmTimer = 0;
  let along = false; // the focus is moving along a row (◀ ▶), not between rows
  let reportedPaint = false;
  const fullRatings = new Map(); // serverId:ratingKey → Rating[] (hub list items only carry flat rating/audienceRating)
  const ratingInflight = new Set();
  // An episode shows under its show's name, so its show's scores go with it:
  // the episode's own read as a different score for the same show.
  const ratedKey = it => (it.type === 'episode' && it.grandparentRatingKey) || it.ratingKey;
  function heroScores(it) {
    if (ratedKey(it) === it.ratingKey) { renderRatings(heroRatings, it, 'home'); return; }
    const list = fullRatings.get(serverOf(it).id + ':' + ratedKey(it));
    renderRatings(heroRatings, Object.assign({}, it, { Rating: list || [], rating: 0, audienceRating: 0 }), 'home');
  }
  function fillRatings(items) {
    const list = Array.isArray(items) ? items : [items];
    const byServer = new Map();
    for (const it of list) {
      if (!it || (it.Rating && ratedKey(it) === it.ratingKey) || !it.ratingKey || it.seerr || it.remote) continue;
      const s = serverOf(it);
      if (!s) continue;
      const key = s.id + ':' + ratedKey(it);
      if (fullRatings.has(key)) {
        if (ratedKey(it) === it.ratingKey) it.Rating = fullRatings.get(key);
        if (heroItem === it) heroScores(it);
        continue;
      }
      if (ratingInflight.has(key)) continue;
      ratingInflight.add(key);
      let entry = byServer.get(s);
      if (!entry) { entry = { items: new Map(), keys: [] }; byServer.set(s, entry); }
      entry.keys.push(String(ratedKey(it)));
      if (ratedKey(it) === it.ratingKey) entry.items.set(String(it.ratingKey), it);
    }
    byServer.forEach((entry, s) => {
      for (let i = 0; i < entry.keys.length; i += 20) {
        const chunk = entry.keys.slice(i, i + 20);
        s.ratingsBatch(chunk).then(meta => {
          const found = new Set();
          for (const full of meta) {
            const rk = String(full.ratingKey);
            found.add(rk);
            const key = s.id + ':' + rk;
            ratingInflight.delete(key);
            const rlist = full.Rating || [];
            fullRatings.set(key, rlist);
            const it = entry.items.get(rk);
            if (it) {
              it.Rating = rlist;
              if (full.Guid && !it.Guid) it.Guid = full.Guid;
            }
            if (!dead && heroItem && heroItem.ratingKey && serverOf(heroItem) === s && String(ratedKey(heroItem)) === rk) heroScores(heroItem);
          }
          for (const rk of chunk) {
            if (!found.has(rk)) {
              const key = s.id + ':' + rk;
              ratingInflight.delete(key);
              fullRatings.set(key, []);
            }
          }
        }, () => {
          for (const rk of chunk) ratingInflight.delete(s.id + ':' + rk);
        });
      }
    });
  }
  function ratingWindow() {
    const cur = rows[rowIndex];
    if (!cur) return [];
    const out = cur.items.slice(Math.max(0, cur.index - 2), cur.index + 8);
    const next = rows[rowIndex + 1];
    if (next) out.push(...next.items.slice(Math.max(0, next.index - 1), next.index + 5));
    const prev = rows[rowIndex - 1];
    if (prev && prev.current()) out.push(prev.current());
    return out;
  }

  let builtShelves = shelvesVersion();

  // The top bar's entries: the libraries, the shared servers' libraries, the shelves and icons.
  function buildNav(sections) {
    homeSections = sections; // the carousel's random picks come from these
    bar.build(sections, extraSections);
  }

  function renderNav() {
    bar.focus(zone === 'nav');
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
    const which = item.type === 'episode' ? (spoilerTitle(item) ? '' : episodeTitle(item))
      : item.type === 'season' ? item.title + (item.leafCount ? '\u00a0\u00a0\u00a0' + item.leafCount + (item.leafCount === 1 ? ' episode' : ' episodes') : '') : '';
    const rest = metaLine(item, { score: false });
    setText(heroMeta, which && rest ? which + '\u00a0\u00a0\u00a0' + rest : which || rest);
    if ((!item.Rating || ratedKey(item) !== item.ratingKey) && item.ratingKey && !item.seerr && !item.remote && server) {
      const cached = fullRatings.get(server.id + ':' + ratedKey(item));
      if (cached) {
        if (ratedKey(item) === item.ratingKey) item.Rating = cached;
        heroScores(item);
      } else {
        heroRatings._item = item;
        heroRatings._html = '';
        heroRatings.innerHTML = '';
        // Grab the focused item plus the nearby window in one lightweight batch.
        fillRatings(zone === 'rows' ? [item].concat(ratingWindow()) : item);
      }
    } else {
      renderRatings(heroRatings, item, 'home');
    }
    setSummary(heroSummary, item.summary || '');
    // A season without a summary of its own gets its show's.
    if (item.type === 'season' && !item.summary) {
      server.seasonSummary(item).then(text => { if (heroItem === item) setSummary(heroSummary, text); });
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
    // Warm the logo and backdrop for immediate neighbours after focus settles.
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => {
      if (dead || !visible || isFast()) return;
      if (zone === 'hero') { if (heroItem) { loadDetails(heroItem).catch(() => {}); fillRatings(heroItem); } return; }
      if (zone !== 'rows') return;
      const cur = rows[rowIndex];
      if (!cur) return;
      // The focused title's plex.tv record, so its advisory and ratings are ready for OK.
      if (cur.current()) loadDetails(cur.current()).catch(() => {});
      // Batch-warm ratings for the visible row window + next row in one lightweight request.
      fillRatings(ratingWindow());
      // Logos for the next 5 tiles in the row (+ prev & row below); 1344×756 backdrops wait until focused.
      const near = cur.items.slice(Math.max(0, cur.index - 1), cur.index + 6);
      if (rows[rowIndex + 1] && rows[rowIndex + 1].current()) near.push(rows[rowIndex + 1].current());
      const urls = [];
      near.forEach(it => {
        if (!it || it === cur.current()) return;
        const s = serverOf(it);
        if (!s) return;
        const lp = clearLogo(it);
        if (lp) urls.push(s.image(lp, 640, 200, { format: 'png' }));
      });
      if (urls.length) prefetch(urls);
    }, 260);
  }

  let pendingHero = null;
  // Quick moves along a row (ui/stepinfo.js focusSettle): the details stay on
  // the title last landed on and its picture goes; they come in once it settles.
  const settle = focusSettle(() => {
    clearTimeout(heroTimer); heroTimer = null;
    clearTimeout(artTimer);
    hero.set(''); hero.playTrailer(null);
  }, item => {
    if (!dead && zone === 'rows') showHero(item);
  });
  function onFocusItem(item) {
    if (zone === 'hero') return; // the carousel owns the hero
    pendingHero = item;
    if (!along) settle.cancel();
    else if (settle.move(item)) return;
    // Defer hero text/logo/spoiler updates so the focus transition commits on
    // frame 0 with no synchronous layout work blocking it, without starving
    // updates while holding Up/Down.
    if (!heroTimer) {
      heroTimer = setTimeout(() => {
        heroTimer = null;
        if (zone === 'rows' && pendingHero) showHero(pendingHero);
      }, isFast() ? 120 : 60);
    }
  }

  function setFeatured(r) {
    // Keep the slide on the same item across refreshes when it's still featured.
    const was = featured[slide] && featured[slide].ratingKey;
    featured = r.items;
    featuredLabel = r.label || '';
    slide = Math.max(0, featured.findIndex(m => m.ratingKey === was));
    const logoUrls = [];
    fillRatings(featured);
    featured.forEach(it => {
      const s = serverOf(it);
      const lp = s && clearLogo(it);
      if (lp) logoUrls.push(s.image(lp, 640, 200, { format: 'png' }));
    });
    if (logoUrls.length) prefetch(logoUrls);
  }

  function showSlide() {
    const item = featured[slide];
    const eyebrow = item ? (item._carouselLabel || featuredLabel) : '';
    setText(heroEyebrow, eyebrow);
    heroEyebrow.style.visibility = '';
    if (!item) return;
    showHero(item);
    // Avoid the eyebrow jumping upward when a logo finishes decoding above it.
    if (eyebrow && clearLogo(item) && !(heroLogo.complete && heroLogo.naturalHeight)) {
      heroEyebrow.style.visibility = 'hidden';
      const reveal = () => { if (heroItem === item) heroEyebrow.style.visibility = ''; };
      heroLogo.addEventListener('load', reveal, { once: true });
      heroLogo.addEventListener('error', reveal, { once: true });
    }
    const opensPage = pref('carouselAction') !== 'play';
    heroPlayIcon.innerHTML = opensPage ? icons.info : icons.play;
    setText(heroPlayLabel, opensPage ? 'Details' : item.viewOffset ? 'Resume' : item.type === 'show' || item.type === 'season' ? 'Play next' : 'Play');
    if (heroDots.children.length !== featured.length) {
      heroDots.innerHTML = '';
      featured.forEach((_, i) => h('i', i === slide ? 'on' : '', heroDots));
    } else {
      Array.from(heroDots.children).forEach((d, i) => toggleClass(d, 'on', i === slide));
    }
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
    if (zone !== 'rows') {
      clearTimeout(heroTimer);
      heroTimer = null;
      pendingHero = null;
      hero.stopTrailer(); // the carousel turns its slides over
    }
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
      r.el.style.top = y + 'px';
      y += r.height;
    });
  }

  // Rows above the focused one stand the details' height higher; the track
  // puts the focused row at ROWS_TOP.
  // Paints held rows (see FIRST_ROWS): one at a time, after the posters on screen.
  function paintHeldRows() {
    releaseTimer = 0;
    if (dead) return;
    const next = rows.find(r => r.held);
    if (!next) return;
    if (busy() && Date.now() - holdSince < HOLD_MS) { releaseTimer = setTimeout(paintHeldRows, 100); return; }
    next.paint();
    releaseTimer = setTimeout(paintHeldRows, 120);
  }

  function scheduleHeldRows() {
    if (releaseTimer || !rows.some(r => r.held)) return;
    holdSince = Date.now();
    releaseTimer = setTimeout(paintHeldRows, 100);
  }

  function renderRows() {
    // The row in focus, and the one below it, always paint.
    [rowIndex, rowIndex + 1].forEach(i => rows[i] && rows[i].paint());
    rows.forEach((r, i) => {
      r.setActive(zone === 'rows' && i === rowIndex);
      toggleClass(r.el, 'above', i < rowIndex);
      toggleClass(r.el, 'row-far', Math.abs(i - rowIndex) > 2);
      setTransform(r.el, i < rowIndex ? 'translateY(' + (-DETAILS_H) + 'px)' : '');
    });
    setTransform(track, 'translateY(' + (ROWS_TOP - (offsets[rowIndex] || 0)) + 'px)');
  }

  let hideWatched = pref('hideWatched') !== 'off';
  let artRuns = router.pushCount('artwork');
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
    const focusedRow = rows[rowIndex];
    const focusedHubId = focusedRow && focusedRow.hubId;
    const focusedKey = focusedRow && focusedRow.current() && focusedRow.current().ratingKey;
    const canReuse = builtWith === prefsVersion();
    const byId = new Map();
    if (canReuse) rows.forEach(r => { if (r.hubId) byId.set(r.hubId, r); });
    const kept = new Set();
    const nextRows = hubs.map((hb, i) => {
      const kind = kindFor(hb);
      const hasMore = !!(hb.more && hb.key);
      const existing = canReuse ? byId.get(hb.hubIdentifier) : null;
      if (existing && !kept.has(existing) && existing.kind === kind && !!existing.more === hasMore) {
        kept.add(existing);
        existing.setItems(hb.Metadata, existing === focusedRow ? focusedKey : null);
        return existing;
      }
      const resumable = /continue|ondeck/i.test(hb.hubIdentifier);
      // Settings → Continue Watching: OK can resume instead of opening the page.
      // Settings → Home → Episode: OK can play instead of opening the page.
      const select = item => {
        if (resumable && pref('continueWatching') === 'play') playItem(item, { offset: item.viewOffset || 0 });
        else if (!resumable && item.type === 'episode') selectEpisode(item);
        else openItem(item);
      };
      const isMusic = /^(artist|album|track)$/.test(hb.type || '')
        || (hb.Metadata && hb.Metadata.length && hb.Metadata.every(m => m && /^(artist|album|track)$/.test(m.type || '')));
      const baseSize = homeTileSize(kind);
      const tileSize = isMusic && kind === 'poster' ? { w: baseSize.w, h: baseSize.w } : baseSize;
      const menu = (item, _reload, anchor) => itemMenu(item, { continueWatching: resumable, onChange: load, anchor, beside: !!anchor });
      // Plex says there's more than the row holds: a View all tile at the end.
      const more = hasMore
        ? { onSelect: () => openHub({ title: hb.title, key: hb.key, $srv: hb.$srv }, { select, menu, play: item => playItem(item), square: isMusic }) }
        : null;
      const row = new Row({
        // Posters by default, Continue Watching included (an episode shows its
        // show's poster, with the progress bar).
        title: hb.title, kind, caption: kind === 'wide', items: hb.Metadata, size: tileSize,
        onFocus: onFocusItem, onSelect: select, more, held: i >= FIRST_ROWS,
      });
      row.hubId = hb.hubIdentifier;
      return row;
    });
    if (!canReuse) {
      track.innerHTML = '';
    } else {
      rows.forEach(r => { if (!kept.has(r) && r.el.parentNode === track) track.removeChild(r.el); });
    }
    rows = nextRows;
    builtWith = prefsVersion();
    const keptFocus = focusedHubId ? rows.findIndex(r => r.hubId === focusedHubId) : -1;
    rowIndex = keptFocus >= 0 ? keptFocus : Math.min(rowIndex, Math.max(0, rows.length - 1));
    layoutRows();
    rows.forEach(r => { if (r.el.parentNode !== track) track.appendChild(r.el); });
    scheduleHeldRows();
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
    const wantShared = session.shared.length && pref('sharedOnHome');
    if (!wantShared) lastShared = null;
    const sharedAsked = wantShared ? sharedHubs().then(o => { others = o; lastShared = o; return o; }) : null;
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
      if (lists) store.set('hasPlaylists:' + me, lists.length > 0 || undefined);
      // Which libraries have collections: a count each (no items fetched).
      const counts = await Promise.all(sections.map(s => server.collections(s.key, 0, 0).then(r => r.total || 0, () => 0)));
      const collectionSections = sections.filter((s, i) => counts[i] > 0).map(s => ({ key: s.key, title: s.title, type: s.type }));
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
  load();

  function resetToTop() {
    rowIndex = 0;
    rows.forEach(r => r.focusIndex(0));
    if (heroOn()) {
      slide = 0;
      setZone('hero');
      showSlide();
    } else if (rows.length) {
      setZone('rows');
      onFocusItem(rows[0].shown());
    } else {
      setZone('nav');
    }
  }

  return {
    el,
    name: 'home',
    destroy() { dead = true; settle.cancel(); unwatchSeerr(); bar.destroy(); clearTimeout(releaseTimer); clearInterval(refreshTimer); clearInterval(slideTimer); document.removeEventListener('visibilitychange', onWake); unwatch(); unwatchShared(); unwatchTitles(); hero.destroy(); },
    onHide() { visible = false; armSlides(); hero.stopTrailer(); },
    onShow() {
      visible = true;
      ambience.restore();
      if (hideWatched !== (pref('hideWatched') !== 'off')) { hideWatched = pref('hideWatched') !== 'off'; load(); }
      if (sharedHomeWas !== pref('sharedOnHome')) { sharedHomeWas = pref('sharedOnHome'); load(); }
      rows.forEach(r => r.render());
      bar.show(); // widths can't be measured while the screen was hidden
      renderNav();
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
      // Skip a full reload right after returning from the artwork picker so
      // only the changed tile updates without flickering the hero/logo.
      const fromArtwork = router.pushCount('artwork') !== artRuns;
      artRuns = router.pushCount('artwork');
      if (!fromArtwork && (Date.now() - loadedAt > 5000 || builtShelves !== shelvesVersion())) load();
      checkWhatsNew();
      maybeShowThankYou();
    },
    onKey(action) {
      if (zone === 'nav') {
        if (bar.onKey(action)) return true;
        if (bar.isSide && (action === 'right' || action === 'back')) { setZone(heroOn() && rowIndex === 0 ? 'hero' : rows.length ? 'rows' : 'hero'); return true; }
        if (bar.isSide && action === 'up') { setZone(heroOn() ? 'hero' : 'rows'); return true; }
        if (bar.isSide && action === 'down') { setZone(rows.length ? 'rows' : 'hero'); return true; }
        if (!bar.isSide && action === 'down' && heroOn()) { setZone('hero'); return true; }
        if (!bar.isSide && action === 'down' && rows.length) { setZone('rows'); return true; }
        if (action === 'back') { resetToTop(); return true; }
        return true;
      }
      if (zone === 'hero') {
        const item = featured[slide];
        switch (action) {
          case 'left':
            if (bar.isSide && slide === 0) { setZone('nav'); return true; }
            moveSlide(-1); return true;
          case 'right': moveSlide(1); return true;
          case 'up': if (!bar.isSide) { setZone('nav'); return true; } return false;
          case 'down': if (rows.length) setZone('rows'); return true;
          case 'enter': if (item) { if (pref('carouselAction') === 'play') playItem(item, { offset: item.viewOffset || 0 }); else openItem(item); } return true;
          case 'play': case 'playpause': if (item) playItem(item, { offset: item.viewOffset || 0 }); return true;
          case 'info': if (item) openItem(item); return true;
          // Hold OK: the item's menu, with Not interested first (out of the carousel for good).
          case 'menu': if (item) itemMenu(item, { onChange: load, extra: [{ icon: icons.close, label: 'Not interested', run: () => { notInterested(item); load(); } }] }); return true;
          case 'back': resetToTop(); return true;
        }
        return false;
      }
      const row = rows[rowIndex];
      if (!row) {
        if (action === 'left' && bar.isSide) { zone = 'nav'; renderNav(); return true; }
        if (action === 'up' && !bar.isSide) { zone = 'nav'; renderNav(); return true; }
        if (action === 'enter') { load(); return true; }
        if (action === 'back') { resetToTop(); return true; }
        return false;
      }
      switch (action) {
        case 'left': along = true; if (!row.move(-1) && bar.isSide) setZone('nav'); along = false; return true;
        case 'right': along = true; row.move(1); along = false; return true;
        case 'up':
          if (rowIndex === 0) {
            if (heroOn()) { setZone('hero'); return true; }
            if (!bar.isSide) { setZone('nav'); return true; }
            return false;
          }
          // The old details tuck down behind their row; the new come down with theirs.
          stepDetails(info, rows[rowIndex - 1].height, -(rows[rowIndex - 1].height + DETAILS_H));
          rowIndex--; renderRows();
          clearTimeout(heroTimer); heroTimer = 0; pendingHero = null;
          showHero(rows[rowIndex].shown());
          return true;
        case 'down':
          if (rowIndex < rows.length - 1) {
            stepDetails(info, -(row.height + DETAILS_H), row.height);
            rowIndex++; renderRows();
            clearTimeout(heroTimer); heroTimer = 0; pendingHero = null;
            showHero(rows[rowIndex].shown());
          }
          return true;
        case 'enter': row.select(); return true;
        case 'play': case 'playpause': if (row.current()) playItem(row.current()); return true;
        case 'menu': if (row.current()) { const anchor = row.currentEl(); itemMenu(row.current(), { continueWatching: /continue|ondeck/i.test(row.hubId), onChange: load, anchor, beside: !!anchor }); } return true;
        case 'back':
          resetToTop();
          return true;
      }
      return false;
    },
  };
}

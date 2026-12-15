// The top bar: J-FLIX, the libraries, the pinned shelves, the icons and the
// clock. Home has it at the top of its page; Insights, Explore and Watchlist
// have the same one, so from any of them you can get to another (or Home)
// without a Home button in the way. Its entries, their order and what's hidden
// are this user's (util/topbar.js). Home stays first.
//
// From one of those pages an entry goes Home first (router.home), so it opens
// over Home and Back from it lands on Home, not on the page you came from.
import { h, setTransform, toggleClass } from '../util/dom.js';
import * as router from '../router.js';
import * as store from '../util/store.js';
import { session, serverOf, isShared } from '../session.js';
import { pref } from '../util/prefs.js';
import { barShelves, shelvesVersion } from '../util/shelves.js';
import { arrangeNav, topBarVersion } from '../util/topbar.js';
import { isAdmin } from '../homeUsers.js';
import { sectionLabel, serverDot } from '../plex/shared.js';
import { openLibrary, openShelf, openPlaylists, openAllCollections, homeShuffle, openMergedLibrary,
  openWatchlist, openExplore, openInsights, openSearch, openSettings } from '../nav.js';
import { addClock } from './clock.js';
import { showMenu } from './menu.js';
import * as icons from './icons.js';
import { warn } from '../util/log.js';

export function sectionBarId(s) {
  return s ? (isShared(s) ? 'section:' + s.$srv + ':' + s.key : 'section:' + s.key) : '';
}

// Remember the user's last selection in the expanded left drawer across screens.
let lastSideIndex = -1;

// current: the page the bar is on ('home', or its entry: 'explore', 'watchlist', 'insights', or sectionBarId(section)).
export function TopNav(parent, { current = 'home' } = {}) {
  // Library screens have their own title and tabs at the top, so the bar slides
  // down as a drawer; Home and secondary pages (Explore, Watchlist, Collections,
  // Insights) keep the bar visible.
  const drawer = current.indexOf('section:') === 0;
  const el = h('header', 'topbar' + (drawer ? ' topbar-drawer' : ''), parent);
  const cue = drawer ? h('div', 'topbar-cue', parent) : null;
  if (cue) cue.innerHTML = '<svg viewBox="0 0 24 12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l7-6 7 6"/></svg>';
  const brand = h('div', 'brand', el);
  const brandImg = h('img', 'brand-logo', brand);
  brandImg.src = 'img/jflix-logo.png';
  brandImg.alt = 'J-FLIX';
  // The nav is a clip with a sliding track, so any number of libraries fits.
  const navEl = h('nav', 'nav', el);
  const navTrack = h('div', 'nav-track', navEl);
  const clock = addClock(el);

  // Left-side menu mode (Settings → Home → Menu bar → Left): a floating rail
  // bubble on the left edge that opens into a full J-FLIX drawer, plus a
  // top-right clock so the top of the screen is free.
  const isSide = () => pref('menuBar') === 'left';
  toggleClass(parent, 'menu-left', isSide());
  const sideLogoHost = h('div', 'sidenav-logo-host', parent);
  const sideLogoImg = h('img', 'brand-logo', sideLogoHost);
  sideLogoImg.src = 'img/jflix-logo.png';
  sideLogoImg.alt = 'J-FLIX';
  const sideClockHost = h('div', 'sidenav-clock-host', parent);
  const sideClock = addClock(sideClockHost);
  const railEl = h('div', 'sidenav-rail', parent);
  const railAvatar = h('div', 'sidenav-avatar', railEl);
  const railIcons = h('div', 'sidenav-rail-icons', railEl);
  const railSearch = h('div', 'sidenav-rail-ico', railIcons); railSearch.innerHTML = icons.search;
  const railHome = h('div', 'sidenav-rail-ico', railIcons); railHome.innerHTML = icons.home;
  const railMenu = h('div', 'sidenav-rail-ico', railIcons);
  railMenu.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';

  const scrimEl = h('div', 'sidenav-scrim', parent);
  const drawerEl = h('aside', 'sidenav-drawer', parent);
  const drawerHead = h('div', 'sidenav-head', drawerEl);
  const drawerAvatar = h('div', 'sidenav-avatar sidenav-avatar-lg', drawerHead);
  const drawerUserWrap = h('div', 'sidenav-user', drawerHead);
  const drawerUserName = h('div', 'sidenav-user-name', drawerUserWrap);
  const drawerClip = h('div', 'sidenav-clip', drawerEl);
  const drawerTrack = h('div', 'sidenav-track', drawerClip);
  function fillAvatar(box) {
    const u = session.user;
    const thumb = (u && u.thumb) || '';
    if (box.dataset.thumb === thumb && box.firstChild) return;
    box.dataset.thumb = thumb;
    box.innerHTML = '';
    if (thumb) {
      const img = h('img', '', box);
      img.alt = '';
      img.src = thumb;
    } else {
      const name = (u && (u.title || u.username)) || '?';
      h('span', 'sidenav-initial', box).textContent = name.charAt(0).toUpperCase();
    }
  }
  fillAvatar(railAvatar);
  fillAvatar(drawerAvatar);

  const NAV_PAD = 80; // wider than the 64px edge fade in app.css
  const isCurrent = n => !!n && (n.barId || n.id) === current;
  let items = [];
  let sideItems = [];
  let index = -1;        // the focused entry; the page's own one until the bar is focused
  let sideIndex = 0;
  let sideScroll = 0;
  let sideOpen = false;  // left drawer expanded
  let scroll = 0;
  let focused = false;
  let sections = [];     // the libraries
  let shared = [];       // the shared servers' libraries
  let collectionSections = []; // libraries with collections (a Collections entry)
  let inlineShelves = Infinity;
  let inlineLibs = Infinity;
  let builtTopBar = -1;
  let builtShelves = -1;
  let builtLibsMode = '';
  let builtShelvesMode = '';
  let builtSharedLibsMode = '';
  let builtMenuBar = '';
  let fitted = false;
  let alive = true;

  // The libraries, shelves and icons, in this user's order (util/topbar.js).
  // The shelves are one block: as many as the bar has room for, or all in a list.
  function build(list = sections, others = shared) {
    sections = list;
    shared = others;
    // Settings → Home → Shelves / Libraries in the top bar.
    const all = barShelves();
    const inline = pref('shelvesInBar') === 'list' ? [] : all.slice(0, inlineShelves);
    navTrack.innerHTML = '';
    const me = (session.user && session.user.uuid) || '';
    collectionSections = store.get('collectionSections:' + me, []);
    const hasPlaylists = !!store.get('hasPlaylists:' + me);
    const extra = session.shared.length && pref('sharedLibsInBar') !== 'more' ? shared : [];
    const firstOfKind = {};
    const entries = list.map(s => {
      const also = firstOfKind[s.type] ? [] : extra.filter(x => x.type === s.type);
      firstOfKind[s.type] = true;
      return { navId: 'section:' + s.key, items: [{ label: s.title, id: 'section', barId: sectionBarId(s), section: s, also }] };
    }).concat(extra.filter(x => !list.some(s => s.type === x.type))
      .map(x => ({ navId: 'section:' + x.$srv + ':' + x.key, items: [{ label: sectionLabel(x), id: 'section', barId: sectionBarId(x), section: x, also: [] }] })))
      .concat(all.length ? [{ navId: 'shelves', items: inline.map(sh => ({ label: sh.title, id: 'shelf', shelf: sh }))
        .concat(all.length > inline.length ? [{ label: 'Pinned', id: 'shelves' }] : []) }] : [])
      .concat([{ navId: 'explore', items: [{ label: 'Explore', id: 'explore', icon: icons.compass }] }])
      .concat([{ navId: 'watchlist', items: [{ label: 'Watchlist', id: 'watchlist', icon: icons.bookmark }] }])
      .concat(hasPlaylists ? [{ navId: 'playlists', items: [{ label: 'Playlists', id: 'playlists', icon: icons.list }] }] : [])
      .concat(list.some(s => s.type === 'movie' || s.type === 'show') ? [{ navId: 'shuffle', items: [{ label: 'Shuffle', id: 'shuffle', icon: icons.shuffle }] }] : [])
      // The watch history is the server owner's to read.
      .concat(isAdmin() ? [{ navId: 'insights', items: [{ label: 'Insights', id: 'insights', icon: icons.insights }] }] : [])
      .concat([{ navId: 'search', items: [{ label: 'Search', id: 'search', icon: icons.search }] },
        { navId: 'settings', items: [{ label: 'Settings', id: 'settings', icon: icons.gear }] }]);
    let arranged = [].concat.apply([], arrangeNav(entries).map(e => e.items));
    const libsMode = pref('libsInBar');
    if (libsMode !== 'scroll') {
      const maxLibs = libsMode === 'list' ? 0 : inlineLibs;
      const allLibItems = arranged.filter(n => n.id === 'section');
      if (allLibItems.length > maxLibs) {
        const overflow = allLibItems.slice(maxLibs);
        let kept = 0;
        let placedMore = false;
        const next = [];
        arranged.forEach(n => {
          if (n.id !== 'section') { next.push(n); return; }
          if (kept < maxLibs) { next.push(n); kept++; return; }
          if (!placedMore) {
            next.push({ label: maxLibs > 0 ? 'More' : 'Libraries', id: 'moreLibs', libs: overflow });
            placedMore = true;
          }
        });
        arranged = next;
      }
    }
    // Always offer a More menu when other servers are connected, so their
    // libraries can be browsed from the bottom of More.
    if (session.shared.length && !arranged.some(n => n.id === 'moreLibs')) {
      const lastLib = arranged.map(n => n.id === 'section').lastIndexOf(true);
      arranged.splice(lastLib >= 0 ? lastLib + 1 : 0, 0, { label: 'More', id: 'moreLibs', libs: [] });
    }
    items = [{ label: 'Home', id: 'home' }].concat(arranged);
    builtTopBar = topBarVersion();
    builtShelves = shelvesVersion();
    builtLibsMode = libsMode;
    builtShelvesMode = pref('shelvesInBar');
    builtSharedLibsMode = pref('sharedLibsInBar');
    builtMenuBar = pref('menuBar');
    if (index < 0 || (!focused && current !== 'home')) {
      const cur = items.findIndex(isCurrent);
      if (cur >= 0) index = cur;
      else if (index < 0) index = 0;
    }
    index = Math.min(index, items.length - 1);
    items.forEach((n, i) => {
      // A line between names and icons, wherever one turns into the other, and
      // around the pinned ones, so they don't read as libraries.
      const pinned = x => x.id === 'shelf' || x.id === 'shelves';
      if (i > 0 && (!!n.icon !== !!items[i - 1].icon || pinned(n) !== pinned(items[i - 1]))) h('i', 'nav-sep', navTrack);
      n.el = h('div', 'nav-item' + (n.icon ? ' nav-icon' : '') + (n.id === 'shelf' ? ' nav-shelf' : ''), navTrack);
      if (n.icon) n.el.innerHTML = n.icon;
      else h('span', '', n.el).textContent = n.label + (n.id === 'shelves' || n.id === 'moreLibs' || (n.also && n.also.length) ? '  ▾' : '');
    });
    buildSide(entries, all);
    fitNav();
    render();
  }

  // Build the expanded left drawer's vertical list: Home, Libraries (in the
  // user's primary order), Pinned (if any), and Secondary menus (in the user's
  // secondary order), respecting hidden items.
  function buildSide(entries, allShelves) {
    fillAvatar(railAvatar);
    fillAvatar(drawerAvatar);
    const u = session.user;
    drawerUserName.textContent = (u && (u.title || u.username)) || 'J-FLIX';
    const showSideLogo = current === 'home' && pref('homeLogo');
    toggleClass(sideLogoHost, 'hidden', !showSideLogo);
    toggleClass(parent, 'no-brand', !showSideLogo);

    drawerTrack.innerHTML = '';
    const libIcon = type => type === 'show' ? icons.tv : type === 'artist' ? icons.music : type === 'photo' ? icons.picture : icons.film;
    const arranged = arrangeNav(entries);
    const libEntries = [];
    const shelfEntries = [];
    const secondaryEntries = [];

    arranged.forEach(e => {
      if (e.navId === 'shelves') {
        allShelves.forEach(sh => {
          shelfEntries.push({ label: sh.title, id: 'shelf', shelf: sh, icon: sh.kind === 'playlist' ? icons.list : icons.collection });
        });
      } else {
        e.items.forEach(n => {
          const item = Object.assign({}, n);
          if (item.id === 'section') {
            item.icon = libIcon(item.section.type);
            libEntries.push(item);
          } else {
            secondaryEntries.push(item);
          }
        });
      }
    });
    if (session.shared.length) {
      libEntries.push({ label: 'More...', id: 'moreLibs', libs: [], icon: icons.people });
    }

    sideItems = [];
    const addRow = n => {
      const row = h('div', 'sidenav-item', drawerTrack);
      const ico = h('span', 'sidenav-item-ico', row);
      ico.innerHTML = n.icon || icons.film;
      h('span', 'sidenav-item-label', row).textContent = n.label;
      if (n.id === 'section' && isShared(n.section)) {
        const dot = h('span', 'sidenav-item-end', row);
        dot.innerHTML = serverDot(serverOf(n.section));
      } else if (n.also && n.also.length) {
        h('span', 'sidenav-item-chev', row).textContent = '▾';
      }
      n.sideEl = row;
      sideItems.push(n);
    };
    const addHeading = text => {
      const hd = h('div', 'sidenav-heading', drawerTrack);
      h('span', '', hd).textContent = text;
    };

    addRow({ label: 'Home', id: 'home', icon: icons.home });
    if (libEntries.length) {
      addHeading('Libraries');
      libEntries.forEach(addRow);
    }
    if (shelfEntries.length) {
      addHeading('Pinned');
      shelfEntries.forEach(addRow);
    }
    if (secondaryEntries.length) {
      addHeading('Shortcuts');
      secondaryEntries.forEach(addRow);
    }

    if (lastSideIndex >= 0) {
      sideIndex = Math.min(sideItems.length - 1, lastSideIndex);
    } else {
      const cur = sideItems.findIndex(isCurrent);
      if (cur >= 0 && !sideOpen) sideIndex = cur;
      sideIndex = Math.max(0, Math.min(sideItems.length - 1, sideIndex));
    }
  }

  function scrollSide() {
    const room = drawerClip.clientHeight;
    if (!room) return;
    const max = Math.max(0, drawerTrack.offsetHeight - room);
    const n = sideItems[sideIndex];
    if (sideOpen && n && n.sideEl) {
      const top = n.sideEl.offsetTop;
      const bottom = top + n.sideEl.offsetHeight;
      const pad = 48;
      if (top - pad < sideScroll) sideScroll = top - pad;
      else if (bottom + pad > sideScroll + room) sideScroll = bottom + pad - room;
    }
    sideScroll = Math.round(Math.max(0, Math.min(max, sideScroll)));
    setTransform(drawerTrack, 'translateY(' + (-sideScroll) + 'px)');
  }

  function renderSide() {
    const side = isSide();
    toggleClass(parent, 'menu-left', side);
    if (!side) return;
    toggleClass(railEl, 'focus', focused && !sideOpen);
    toggleClass(railEl, 'hidden-rail', sideOpen);
    toggleClass(drawerEl, 'open', focused && sideOpen);
    toggleClass(scrimEl, 'open', focused && sideOpen);
    scrollSide();
    sideItems.forEach((n, i) => {
      toggleClass(n.sideEl, 'focus', focused && sideOpen && i === sideIndex);
      toggleClass(n.sideEl, 'current', isCurrent(n));
    });
  }

  // Fewer shelves, then fewer libraries in the bar until it fits (measured,
  // so the interface size and the names' widths count).
  function fitNav() {
    const room = navEl.clientWidth;
    if (!room) { fitted = false; return; } // hidden: try again when shown
    fitted = true;
    if (navTrack.offsetWidth <= room) return;
    const shelfCount = items.filter(n => n.id === 'shelf').length;
    if (shelfCount > 0) {
      inlineShelves = shelfCount - 1;
      build(sections, shared);
      return;
    }
    if (pref('libsInBar') === 'fit') {
      const libCount = items.filter(n => n.id === 'section').length;
      if (libCount > 0) {
        inlineLibs = libCount - 1;
        build(sections, shared);
      }
    }
  }

  function refit() {
    inlineShelves = Infinity;
    inlineLibs = Infinity;
    build(sections, shared);
  }

  // Slide the track just enough to keep the focused item clear of the edge fades.
  function scrollNav() {
    const room = navEl.clientWidth;
    if (!room) return; // hidden screen: nothing to measure
    const max = Math.max(0, navTrack.offsetWidth - room);
    const n = items[index];
    if (focused && n) {
      const left = n.el.offsetLeft;
      const right = left + n.el.offsetWidth;
      if (left - NAV_PAD < scroll) scroll = left - NAV_PAD;
      else if (right + NAV_PAD > scroll + room) scroll = right + NAV_PAD - room;
    }
    scroll = Math.round(Math.max(0, Math.min(max, scroll)));
    setTransform(navTrack, 'translateX(' + (-scroll) + 'px)');
    toggleClass(navEl, 'more-left', scroll > 0);
    toggleClass(navEl, 'more-right', scroll < max - 1);
  }

  function render() {
    scrollNav(); // measure before the class writes below dirty the style
    items.forEach((n, i) => {
      toggleClass(n.el, 'focus', focused && i === index);
      toggleClass(n.el, 'current', (n.barId || n.id) === current);
    });
    renderSide();
  }

  // Shown again: widths can't be measured while the screen was hidden, and the
  // bar may have changed (its order, its shelves, a library).
  function show() {
    const showSideLogo = current === 'home' && pref('homeLogo');
    toggleClass(el, 'no-brand', !pref('homeLogo'));
    toggleClass(parent, 'no-brand', !showSideLogo);
    toggleClass(sideLogoHost, 'hidden', !showSideLogo);
    toggleClass(parent, 'menu-left', isSide());
    const barChanged = builtTopBar !== topBarVersion();
    if (!fitted || builtShelves !== shelvesVersion() || barChanged
      || builtLibsMode !== pref('libsInBar') || builtShelvesMode !== pref('shelvesInBar')
      || builtSharedLibsMode !== pref('sharedLibsInBar') || builtMenuBar !== pref('menuBar')) {
      refit();
      if (barChanged && session.server) {
        session.server.sections().then(list => { if (alive) build(list, shared); }, () => {});
      }
    }
    render();
  }

  function focus(on) {
    const entering = on && !focused;
    focused = on;
    if (!on) sideOpen = false;
    if (entering && current !== 'home') {
      const cur = items.findIndex(isCurrent);
      if (cur >= 0) index = cur;
    }
    if (entering && isSide()) {
      if (lastSideIndex >= 0) sideIndex = Math.min(sideItems.length - 1, lastSideIndex);
      else {
        const curSide = sideItems.findIndex(isCurrent);
        if (curSide >= 0) sideIndex = curSide;
      }
    }
    toggleClass(el, 'open', on && !isSide());
    if (cue) toggleClass(cue, 'hidden', on || isSide());
    render();
  }

  // Left, right and OK on the bar (or rail/drawer in Left mode).
  function onKey(action) {
    if (isSide()) {
      if (sideOpen) {
        if (action === 'up') { sideIndex = sideIndex <= 0 ? sideItems.length - 1 : sideIndex - 1; lastSideIndex = sideIndex; renderSide(); return true; }
        if (action === 'down') { sideIndex = sideIndex >= sideItems.length - 1 ? 0 : sideIndex + 1; lastSideIndex = sideIndex; renderSide(); return true; }
        if (action === 'enter') {
          const picked = sideItems[sideIndex];
          lastSideIndex = sideIndex;
          if (picked) {
            const sub = (picked.id === 'section' && picked.also && picked.also.length) || picked.id === 'moreLibs';
            if (!sub) { sideOpen = false; renderSide(); }
            activate(picked);
          }
          return true;
        }
        if (action === 'back') { sideOpen = false; renderSide(); return true; }
        if (action === 'right') { sideOpen = false; renderSide(); return false; }
        return true;
      }
      if (action === 'enter') {
        sideOpen = true;
        if (lastSideIndex >= 0) sideIndex = Math.min(sideItems.length - 1, lastSideIndex);
        else {
          const curSide = sideItems.findIndex(isCurrent);
          if (curSide >= 0) sideIndex = curSide;
        }
        renderSide();
        return true;
      }
      if (action === 'right' || action === 'up' || action === 'down' || action === 'back') return false;
      return true;
    }
    if (action === 'left') { index = Math.max(0, index - 1); render(); return true; }
    if (action === 'right') { index = Math.min(items.length - 1, index + 1); render(); return true; }
    if (action === 'enter') { activate(items[index]); return true; }
    return false;
  }

  // An entry from one of the bar's pages: Home first, so it opens over Home.
  function from(fn) {
    if (current !== 'home') router.home();
    fn();
  }

  function activate(n) {
    if (!n || ((n.barId || n.id) === current && !(n.also && n.also.length))) return; // the page it's on
    if (n.id === 'section' && n.also && n.also.length) libraryMenu(n);
    else if (n.id === 'section') from(() => openLibrary(n.section));
    else if (n.id === 'shelf') from(() => openShelf(n.shelf));
    else if (n.id === 'shelves') {
      showMenu({ title: 'Pinned', anchor: n.el, oneLine: true, items: barShelves().map(sh => ({
        icon: sh.kind === 'playlist' ? icons.list : icons.collection, label: sh.title, run: () => from(() => openShelf(sh)),
      })) });
    }
    else if (n.id === 'moreLibs') {
      const libIcon = type => type === 'show' ? icons.tv : type === 'artist' ? icons.music : type === 'photo' ? icons.picture : icons.film;
      const fromSide = isSide() && !!n.sideEl;
      const anchor = fromSide ? n.sideEl : n.el;
      const menuItems = n.libs.map(x => ({
        icon: libIcon(x.section.type),
        end: isShared(x.section) ? serverDot(serverOf(x.section)) : undefined,
        label: x.label,
        run: () => (x.also && x.also.length ? libraryMenu(x) : from(() => openLibrary(x.section))),
      }));
      if (session.shared.length) {
        if (menuItems.length) menuItems.push(null);
        session.shared.forEach(srv => {
          const title = srv.name + (srv.owner && srv.owner !== srv.name ? ' · ' + srv.owner : '');
          menuItems.push({
            end: serverDot(srv),
            label: title,
            run: () => serverLibrariesMenu(srv, anchor, libIcon, fromSide),
          });
        });
      }
      showMenu({ title: n.label, anchor, beside: fromSide, oneLine: true, items: menuItems });
    }
    else if (n.id === 'playlists') from(() => openPlaylists());
    else if (n.id === 'shuffle') from(() => homeShuffle(sections.filter(s => s.type === 'movie' || s.type === 'show')));
    else if (n.id === 'watchlist') from(() => openWatchlist());
    else if (n.id === 'explore') from(() => openExplore());
    else if (n.id === 'insights') from(() => openInsights());
    else if (n.id === 'search') from(() => openSearch());
    else if (n.id === 'settings') from(() => openSettings());
    else if (n.id === 'home') from(() => {});
  }

  // One connected secondary server's libraries, opened from the bottom of More.
  async function serverLibrariesMenu(srv, anchor, libIcon, beside = false) {
    let libs = shared.filter(s => serverOf(s) === srv);
    if (!libs.length) libs = await srv.sections().catch(() => []);
    if (!alive) return;
    showMenu({
      title: srv.name,
      anchor,
      beside,
      oneLine: true,
      items: libs.length
        ? libs.map(s => ({ icon: libIcon(s.type), label: s.title, run: () => from(() => openLibrary(s)) }))
        : [{ label: 'No libraries found', run: () => {} }],
    });
  }

  // Movies ▾: every movie library at once, or one of them (yours, then the
  // shared ones, named with their owner).
  function libraryMenu(n) {
    const type = n.section.type;
    const own = sections.filter(s => s.type === type);
    const libs = own.concat(n.also);
    const all = type === 'show' ? 'All TV shows' : type === 'artist' ? 'All music' : 'All movies';
    const icon = type === 'show' ? icons.tv : type === 'artist' ? icons.music : icons.film;
    const fromSide = isSide() && !!n.sideEl;
    showMenu({ title: n.label, anchor: fromSide ? n.sideEl : n.el, beside: fromSide, oneLine: true, items: [
      { icon, label: all, run: () => from(() => openMergedLibrary(all, libs)) },
      null,
    ].concat(libs.map(s => ({ end: isShared(s) ? serverDot(serverOf(s)) : undefined, label: sectionLabel(s), run: () => from(() => openLibrary(s)) }))) });
  }

  // A page's bar: the libraries as Home last had them (its cache), then as the server has them now.
  function load() {
    const server = session.server;
    const cached = store.get('homeCache');
    build(server && cached && cached.server === server.id ? cached.sections || [] : [], store.get('homeSharedSections') || []);
    if (!server) return;
    server.sections().then(list => {
      if (alive) build(list, store.get('homeSharedSections') || []);
    }, e => warn('top bar: libraries not listed', e.message));
  }

  // Widths change once the fonts are in.
  if (document.fonts) document.fonts.ready.then(() => { if (alive) refit(); });

  function destroy() {
    alive = false;
    clock.stop();
    sideClock.stop();
  }

  return { el, get isSide() { return isSide(); }, build, load, refit, show, focus, onKey, destroy };
}

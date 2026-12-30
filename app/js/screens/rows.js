// A titled page of rows, e.g. a library's Recommended page (its own hubs).
import { h, setText, setSummary, setTransform, fitText, toggleClass } from '../util/dom.js';
import * as icons from '../ui/icons.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { showLogo } from '../ui/logo.js';
import { prefetch } from '../ui/images.js';
import { loadDetails } from '../plex/discover.js';
import { renderRatings } from '../ui/ratings.js';
import { spoiler, spoilerTitle, episodeTitle } from '../ui/tile.js';
import { blurSummary } from '../ui/spoilertext.js';
import { metaLine } from '../util/format.js';
import { isFast } from '../input.js';
import { serverOf } from '../session.js';
import { clearLogo, heroArtPath } from './home.js';
import { Row } from '../ui/row.js';
import { openItem, playItem, itemMenu } from '../nav.js';
import { error } from '../util/log.js';
import { LibTabs, takeTabsFocus } from '../ui/libtabs.js';
import { slimHub } from '../util/shelves.js';
import * as store from '../util/store.js';
import { stepDetails, stepLeft, focusSettle, DETAILS_H } from '../ui/stepinfo.js';
import { TopNav, sectionBarId } from '../ui/topnav.js';

const TOP = 200;
const HERO_TOP = 516; // as Home's rows

// load(): Promise<[{ title, items, wide?, continueWatching?, onSelect?, onMenu? }]>
// tabs: a library (section) whose tabs go across the top instead of the
// title, tab the one this page is (ui/libtabs.js).
// hero: laid out as Home, the focused title's details and backdrop above the
// rows (a library's Recommended).
// cache: a store key to keep the rows under and show them from at once (below).
// tools: buttons under the top bar (▲ from the first row), [{ icon, label, active?, run }].
// bar: the top bar's entry this page is (Explore, Watchlist): the bar sits above
// the page, with no title of its own; ▲ from the top goes to it.
export function RowsScreen(title, load, { tabs: tabSection = null, tab = null, hero: withHero = false, cache = '', tools = [], bar: barId = '', square = false } = {}) {
  const el = h('div', 'screen rows-page' + (withHero ? ' rows-hero' : ''));
  const effectiveBar = barId || (tabSection ? sectionBarId(tabSection) : '');
  const topBar = effectiveBar ? TopNav(el, { current: effectiveBar }) : null;
  const ambience = useAmbience();
  const art = withHero ? new HeroArt(el, 'hero-art home-art') : null;
  const info = withHero ? h('div', 'hero-info', el) : null;
  const heroLogo = info && h('img', 'hero-logo', info);
  const heroTitle = info && h('h1', 'hero-title', info);
  const heroMetaRow = info && h('div', 'hero-meta', info);
  const heroMeta = info && h('span', '', heroMetaRow);
  const heroRatings = info && h('span', 'ratings', heroMetaRow);
  const heroSummaryWrap = info && h('div', 'summary-wrap', info);
  const heroSummary = info && h('p', 'hero-summary', heroSummaryWrap);
  let heroItem = null;
  let heroTimer = 0;
  let artTimer = 0;
  let warmTimer = 0;

  // The focused title, as Home shows it.
  function showHero(item) {
    if (!item || item === heroItem) return;
    heroItem = item;
    const server = serverOf(item);
    const logoPath = clearLogo(item);
    showLogo(heroLogo, heroTitle, logoPath ? server.image(logoPath, 640, 200, { format: 'png' }) : '',
      item.type === 'episode' ? item.grandparentTitle : item.title, () => fitText(heroTitle, 64, 40));
    const which = item.type === 'episode' && !spoilerTitle(item) ? episodeTitle(item) : '';
    const rest = metaLine(item, { score: false });
    setText(heroMeta, which && rest ? which + '\u00a0\u00a0\u00a0' + rest : which || rest);
    renderRatings(heroRatings, item);
    setSummary(heroSummary, item.summary || '');
    blurSummary(heroSummaryWrap, heroSummary, spoiler(item) && !!item.summary);
    clearTimeout(artTimer);
    // As Home: a step between rows takes the old picture away at once; once
    // the rows have landed the new colour and picture come.
    const stepping = stepLeft();
    if (stepping) art.set('');
    const url = server.image(heroArtPath(item), 1344, 756);
    if (stepping) new Image().src = url; // fetched while the rows move
    artTimer = setTimeout(() => {
      ambience.set(item.UltraBlurColors);
      art.set(url);
    }, Math.max(isFast() ? 350 : 120, stepping));
    art.playTrailer(item);
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => {
      if (!alive || !visible || isFast() || !rows[rowIndex]) return;
      const cur = rows[rowIndex].row;
      if (cur.current()) loadDetails(cur.current()).catch(() => {});
      const next = rows[rowIndex + 1] && rows[rowIndex + 1].row;
      const near = [cur.items[cur.index - 1], cur.items[cur.index + 1], next && next.current()].filter(Boolean);
      const urls = [];
      near.forEach(it => {
        const s = serverOf(it);
        if (!s) return;
        const lp = clearLogo(it);
        if (lp) urls.push(s.image(lp, 640, 200, { format: 'png' }));
        const ap = heroArtPath(it);
        if (ap) urls.push(s.image(ap, 1344, 756));
      });
      if (urls.length) prefetch(urls);
    }, 260);
  }
  // Quick moves along a row (ui/stepinfo.js focusSettle): the details stay on the
  // title last landed on and its picture goes; they come in once it settles.
  let along = false;
  const settle = focusSettle(() => {
    clearTimeout(heroTimer); clearTimeout(artTimer);
    if (art) { art.set(''); art.playTrailer(null); }
    heroItem = null; // landing back on it brings its picture back
  }, it => { if (alive) showHero(it); });
  function onFocusItem(it) {
    if (!it) return;
    if (!withHero) { ambience.set(it.UltraBlurColors); return; }
    if (!along) settle.cancel();
    else if (settle.move(it)) return;
    clearTimeout(heroTimer);
    heroTimer = setTimeout(() => showHero(it), isFast() ? 160 : 60);
  }
  const libTabs = tabSection ? LibTabs(h('header', 'lib-head' + (topBar ? ' under-bar' : ''), el), tabSection, tab, {
    onLeft: () => { if (topBar && topBar.isSide) { inTabs = false; inBar = true; render(); } },
  }) : null;
  let titleEl = null;
  let toolEls = [];
  const barIcons = { explore: icons.compass, watchlist: icons.bookmark };
  const barIcon = barId && barIcons[barId];
  if (!libTabs && tools.length) {
    const head = h('header', 'ins-head' + (topBar ? ' under-bar' : ''), el);
    if (barIcon) {
      const ico = h('div', 'lib-title lib-icon', head);
      ico.innerHTML = barIcon;
    } else if (!topBar) {
      titleEl = h('h1', 'ins-title', head);
      titleEl.textContent = title;
    }
    const choices = h('div', 'ins-choices', head);
    toolEls = tools.map(() => {
      const b = h('div', 'ins-chip', choices);
      b.iconEl = h('span', 'tool-ico', b);
      b.labelEl = h('span', '', b);
      return b;
    });
  } else if (!libTabs && barIcon) {
    const head = h('header', 'ins-head' + (topBar ? ' under-bar' : ''), el);
    const ico = h('div', 'lib-title lib-icon', head);
    ico.innerHTML = barIcon;
  } else if (!libTabs && !topBar) {
    titleEl = h('h1', 'lib-title rows-title', el);
    titleEl.textContent = title;
  }
  let inTabs = !!(libTabs && takeTabsFocus());
  if (inTabs) libTabs.setActive(true);
  let inTools = false;
  let inBar = false; // focus is on the top bar
  let toolIndex = 0;
  function refreshTools() {
    tools.forEach((t, i) => {
      const b = toolEls[i];
      if (!b) return;
      const ico = typeof t.icon === 'function' ? t.icon() : (t.icon || '');
      if (b._ico !== ico) { b._ico = ico; b.iconEl.innerHTML = ico; }
      setText(b.labelEl, typeof t.label === 'function' ? t.label() : t.label);
      toggleClass(b, 'on', !!(typeof t.active === 'function' ? t.active() : t.active));
    });
  }
  refreshTools();
  const status = h('div', 'rows-status', el);
  const clip = h('div', 'rows-clip', el);
  // With the hero the clip is the whole screen: rows above the focused one
  // go on up past its details and off the top (ui/stepinfo.js).
  // Without the hero, leave 16px inside the clip so focus-magnify's lifted row
  // title (-14px) is never clipped at the top edge.
  const base = withHero ? HERO_TOP : 16;
  const clipTop = withHero ? 0 : (tools.length && !libTabs ? 216 : TOP - 16);
  clip.style.top = clipTop + 'px';
  if (tools.length && !libTabs) status.style.top = '280px';
  const body = h('div', 'rows-body', clip);
  let rows = [];
  let settled = false;
  let allGroups = [];
  let mountedLimit = 4;
  let rowIndex = 0;
  let alive = true;
  let visible = false; // on screen now (the warm-up after focus only runs then)

  function render() {
    if (allGroups.length > rows.length && rowIndex + 3 >= rows.length) {
      mountedLimit = Math.min(allGroups.length, Math.max(mountedLimit, rowIndex + 4));
      show(allGroups);
      return;
    }
    if (libTabs) libTabs.setActive(inTabs);
    if (topBar) topBar.focus(inBar);
    if (toolEls.length) toolEls.forEach((b, i) => toggleClass(b, 'focus', inTools && i === toolIndex));
    rows.forEach((r, i) => {
      r.setActive(!inTabs && !inTools && !inBar && i === rowIndex);
      toggleClass(r.el, 'row-far', Math.abs(i - rowIndex) > 2);
    });
    const row = rows[rowIndex];
    if (row && (!inTabs && !inTools && !inBar || !heroItem)) onFocusItem(row.current());
    if (art && (inTabs || inTools || inBar)) art.stopTrailer();
    if (withHero) rows.forEach((r, i) => { toggleClass(r.el, 'above', i < rowIndex); setTransform(r.el, i < rowIndex ? 'translateY(' + (-DETAILS_H) + 'px)' : ''); });
    setTransform(body, 'translateY(' + (base - (row && rowIndex > 0 ? row.top : 0)) + 'px)');
  }

  // groups → rows. Existing rows with the same title and kind are reused in
  // place so loading or removing other rows never resets the user's scroll.
  // Rows far below the viewport are deferred until the user scrolls near them.
  function show(groups) {
    allGroups = groups.filter(g => g.items.length);
    const limit = Math.max(mountedLimit, rowIndex + 3);
    const visibleGroups = allGroups.slice(0, limit);
    const prevRow = rows[rowIndex];
    const focusedTitle = prevRow ? prevRow.title : null;
    const byKey = new Map();
    rows.forEach(r => {
      const k = r.title + '|' + r.kind;
      if (!byKey.has(k)) byKey.set(k, r);
    });
    const reused = new Set();
    const nextRows = [];
    let y = 0;
    let rebuilt = false;
    visibleGroups.forEach(g => {
      const kind = g.wide ? 'wide' : 'poster';
      const k = g.title + '|' + kind;
      let row = byKey.get(k);
      if (row && !reused.has(row)) {
        reused.add(row);
        const cur = row.current();
        row.setItems(g.items, cur ? cur.ratingKey : null);
      } else {
        rebuilt = true;
        row = new Row({
          title: g.title, kind, size: square && !g.wide ? { w: 240, h: 240 } : undefined, caption: true, items: g.items,
          onFocus: onFocusItem, onSelect: g.onSelect || openItem,
        });
        row.title = g.title;
        row.kind = kind;
        body.appendChild(row.el);
      }
      // Whatever the menu changes (progress cleared, marked watched…), the
      // rows are asked for again, as Home does.
      row.onMenu = g.onMenu || ((it, anchor) => itemMenu(it, { continueWatching: !!g.continueWatching, onChange: refresh, anchor, beside: !!anchor }));
      row.onPlay = g.onPlay || playItem;
      row.top = y;
      row.el.style.top = y + 'px';
      y += row.height + 20;
      nextRows.push(row);
    });
    rows.forEach(r => { if (!reused.has(r) && r.el.parentNode) r.el.parentNode.removeChild(r.el); });
    rows = nextRows;
    const keptRow = focusedTitle != null ? rows.findIndex(r => r.title === focusedTitle) : -1;
    rowIndex = keptRow >= 0 ? keptRow : Math.min(rowIndex, Math.max(0, rows.length - 1));
    setText(status, rows.length ? '' : 'Nothing here.');
    if (rebuilt && !settled) {
      // First layout lands in place: without this the rows would slide down
      // from the top to where they sit. Later rows streaming in keep transitions.
      settled = true;
      el.classList.add('settling');
      render();
      void el.offsetHeight; // laid out without transitions before they're back
      el.classList.remove('settling');
    } else {
      render();
    }
  }

  // cache: the last rows are kept under this key and shown at once next time,
  // while the server is asked again (as Home does). Only for pages whose
  // groups are plain lists (no onSelect and so on).
  const cached = cache && store.get(cache);
  if (cached && cached.length) show(cached.map(g => ({ title: g.title, wide: g.wide, continueWatching: g.continueWatching, items: g.items })));

  // load(emit): emit(groups) shows rows as they come in (coalesced, so a page
  // that fills in piece by piece doesn't rebuild on every answer).
  let pendingGroups = null;
  let pendingTimer = 0;
  const emit = groups => {
    pendingGroups = groups;
    if (pendingTimer) return;
    pendingTimer = setTimeout(() => {
      pendingTimer = 0;
      if (alive && pendingGroups) show(pendingGroups);
    }, 100);
  };
  function refresh() {
    load(emit).then(groups => {
      if (!alive) return;
      clearTimeout(pendingTimer);
      pendingTimer = 0;
      show(groups);
      if (cache) store.set(cache, groups.filter(g => g.items.length).map(g => ({ title: g.title, wide: !!g.wide, continueWatching: !!g.continueWatching, items: slimHub({ Metadata: g.items }).Metadata })));
    }, e => {
      error('rows page failed', e);
      if (!rows.length) setText(status, 'Couldn\'t load this page.');
    });
  }
  if (topBar) topBar.load();
  refresh();

  return {
    el,
    name: 'rows',
    get alive() { return alive; },
    show,
    onShow() {
      visible = true;
      ambience.restore();
      if (topBar) topBar.show();
      rows.forEach(r => r.render());
      if (titleEl) fitText(titleEl, 58, 36);
      if (art && !inTabs && !inTools && rows[rowIndex]) art.playTrailer(rows[rowIndex].current());
    },
    onHide() { visible = false; if (art) art.stopTrailer(); },
    onKey(action) {
      if (inBar) {
        if (topBar.onKey(action)) return true;
        if (topBar.isSide && (action === 'right' || action === 'back')) { inBar = false; render(); return true; }
        if (topBar.isSide && action === 'up') { inBar = false; inTabs = !!libTabs; inTools = !libTabs && !!tools.length; render(); return true; }
        if (topBar.isSide && action === 'down') { inBar = false; inTabs = false; inTools = false; render(); return true; }
        if (!topBar.isSide && action === 'down') { inBar = false; if (libTabs) inTabs = true; render(); return true; }
        return action !== 'back'; // Back leaves the page (Home is under it)
      }
      if (inTabs) {
        if (action === 'back') return false;
        if (action === 'up' && topBar && !topBar.isSide) { inTabs = false; inBar = true; render(); return true; }
        if (action === 'down' && rows.length) { inTabs = false; render(); return true; }
        return libTabs.onKey(action);
      }
      if (inTools) {
        switch (action) {
          case 'left':
            if (toolIndex === 0 && topBar && topBar.isSide) { inTools = false; inBar = true; render(); return true; }
            if (toolIndex === 0) return false; // unused: the app's own left bar takes it
            toolIndex = Math.max(0, toolIndex - 1); render(); return true;
          case 'right': toolIndex = Math.min(tools.length - 1, toolIndex + 1); render(); return true;
          case 'enter': tools[toolIndex].run({ refresh, show, refreshTools, el: toolEls[toolIndex] }); return true;
          case 'down': if (rows.length) { inTools = false; render(); } return true;
          case 'back': return false;
          case 'up':
            if (!topBar || topBar.isSide) return false;
            inTools = false; inBar = true; render(); return true;
        }
        return true;
      }
      const row = rows[rowIndex];
      if (!row) {
        if (action === 'left' && topBar && topBar.isSide) { inBar = true; render(); return true; }
        if (action === 'up' && (libTabs || tools.length)) { inTabs = !!libTabs; inTools = !libTabs; render(); return true; }
        if (action === 'up' && topBar && !topBar.isSide) { inBar = true; render(); return true; }
        return false;
      }
      switch (action) {
        case 'up':
          if (rowIndex > 0) {
            if (info) { const d = row.top - rows[rowIndex - 1].top; stepDetails(info, d, -(d + DETAILS_H)); }
            rowIndex--; render();
            if (withHero && rows[rowIndex]) { clearTimeout(heroTimer); showHero(rows[rowIndex].current()); }
            return true;
          }
          if (libTabs) { inTabs = true; render(); return true; }
          if (tools.length) { inTools = true; render(); return true; }
          if (topBar && !topBar.isSide) { inBar = true; render(); return true; }
          return false;
        case 'down':
          if (rowIndex < rows.length - 1) {
            if (info) { const d = rows[rowIndex + 1].top - row.top; stepDetails(info, -(d + DETAILS_H), d); }
            rowIndex++; render();
            if (withHero && rows[rowIndex]) { clearTimeout(heroTimer); showHero(rows[rowIndex].current()); }
          }
          return true;
        case 'left': {
          along = true;
          const moved = row.move(-1);
          along = false;
          if (moved) return true;
          if (!topBar || !topBar.isSide) return false; // unused: the app's own left bar takes it
          inBar = true; render(); return true;
        }
        case 'right': along = true; row.move(1); along = false; return true;
        case 'enter': row.select(); return true;
        case 'play': case 'playpause': if (row.current()) row.onPlay(row.current()); return true;
        case 'menu': if (row.current()) row.onMenu(row.current(), row.currentEl && row.currentEl()); return true;
        case 'back':
          if (rowIndex > 0 || row.index > 0) { rowIndex = 0; rows.forEach(r => r.focusIndex(0)); render(); return true; }
          return false;
      }
      return false;
    },
    destroy() { alive = false; settle.cancel(); clearTimeout(heroTimer); clearTimeout(artTimer); if (art) art.destroy(); if (topBar) topBar.destroy(); },
  };
}

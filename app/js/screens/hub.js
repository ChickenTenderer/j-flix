// A Home row in full (its "View all" tile): the hub's items as a library-style
// grid, loaded a page at a time from the hub's own key.
import { h, setText, toggleClass } from '../util/dom.js';
import { useAmbience } from '../ui/backdrop.js';
import { Grid } from '../ui/grid.js';
import { W, H } from '../util/screen.js';
import { pref, SPACING } from '../util/prefs.js';
import { serverOf } from '../session.js';
import { metaLine } from '../util/format.js';
import { error } from '../util/log.js';
import { LibTabs, takeTabsFocus } from '../ui/libtabs.js';
import { TopNav, sectionBarId } from '../ui/topnav.js';
import { setFocusLine } from '../ui/focusline.js';

const PAGE = 60;

// hub: { title, key }; select(item) and menu(item) as the row had them.
// Or hub.loadAll(): the whole list at once (a library merged across servers).
// tools: buttons above the grid (▲ from the top row), [{ icon, label, active?, run }];
// icon and label can be functions, read again by refresh(); active lights the
// button. run({ reload, refresh, el }): reload refetches the list (after a
// removal), el is the button.
// menu(item, reload) likewise.
// redraw(): the same items, filled again (one changed in place, e.g. on the Watchlist).
export function HubScreen(hub, { select, menu, play, tools = [], tabs: tabSection = null, tab = null, square = false }) {
  const el = h('div', 'screen library hub-page');
  const ambience = useAmbience();
  const topBar = tabSection ? TopNav(el, { current: sectionBarId(tabSection) }) : null;
  if (topBar) el.classList.add('has-bar');
  const head = h('header', 'lib-head' + (topBar ? ' under-bar' : ''), el);
  let inTabs = !!(tabSection && takeTabsFocus());
  let inTools = false;
  let inBar = false;
  let toolIndex = 0;
  const libTabs = tabSection ? LibTabs(head, tabSection, tab, {
    onLeft: () => { if (topBar && topBar.isSide) { inTabs = false; inBar = true; renderTools(); } },
    onRight: () => { if (tools.length) { inTabs = false; inTools = true; toolIndex = 0; renderTools(); } },
  }) : null;
  if (topBar) topBar.load();
  if (!libTabs) h('h1', 'lib-title', head).textContent = hub.title;
  const toolsEl = h('div', 'lib-tools', head);
  const count = h('div', 'lib-count', libTabs ? toolsEl : head);
  const focusInfo = h('div', 'lib-focus', el);
  let items = [];
  let loading = new Set();
  let alive = true;
  const labelOf = t => (typeof t.label === 'function' ? t.label() : t.label);
  const toolEls = tools.map(() => {
    const b = h('div', 'btn btn-sm', toolsEl);
    b.iconEl = h('span', 'tool-ico', b);
    b.labelEl = h('span', '', b);
    return b;
  });
  function refreshTools() {
    tools.forEach((t, i) => {
      const b = toolEls[i];
      const ico = typeof t.icon === 'function' ? t.icon() : (t.icon || '');
      if (b._ico !== ico) { b._ico = ico; b.iconEl.innerHTML = ico; }
      setText(b.labelEl, labelOf(t));
      toggleClass(b, 'on', !!(typeof t.active === 'function' ? t.active() : t.active));
    });
  }
  refreshTools();
  function renderTools(tabsFromTools = false) {
    toggleClass(el, 'in-tools', inTools || inTabs || inBar);
    if (topBar) topBar.focus(inBar);
    toolEls.forEach((b, i) => toggleClass(b, 'focus', inTools && i === toolIndex));
    if (libTabs && libTabs.active !== inTabs) libTabs.setActive(inTabs, tabsFromTools);
  }
  renderTools();

  const cols = pref('libraryDensity') || 7;
  const gapX = SPACING[pref('gridSpacing')] || SPACING.normal;
  const w = Math.floor((W - 204 - gapX * (cols - 1)) / cols); // 102px margin each side, as in library.js
  const gridTop = 200;
  const grid = new Grid({
    cols, kind: 'grid', size: { w, h: square ? w : Math.round(w * 1.5) }, gapX, gapY: Math.round(gapX * 0.7), captionH: 70,
    top: gridTop, height: H - gridTop,
    getItem: i => items[i],
    onFocus: item => {
      if (!item) { setFocusLine(focusInfo, ''); return; }
      const name = item.type === 'episode' ? item.grandparentTitle + ' · ' + item.title
        : item.type === 'season' ? item.parentTitle + ' · ' + item.title : item.title;
      setFocusLine(focusInfo, name, metaLine(item));
      ambience.set(item.UltraBlurColors);
    },
    onSelect: item => select(item),
    onNeed: (start, end) => {
      for (let p = Math.floor(start / PAGE); p <= Math.floor(end / PAGE); p++) loadPage(p);
    },
  });
  el.insertBefore(grid.el, focusInfo);

  let gen = 0; // reload() starts a new one: what an older load brings is dropped
  async function loadPage(p) {
    await 0; // asked for while the grid is being made (its first range): let it exist first
    if (loading.has(p) || (grid.total && p * PAGE >= grid.total)) return;
    loading.add(p);
    const g = gen;
    try {
      if (hub.loadAll) {
        if (p > 0) return;
        setText(count, 'Loading…');
        const all = await hub.loadAll();
        if (!alive || g !== gen) return;
        items = all;
        // Every page is here now: the grid doesn't ask again.
        for (let q = 0; q * PAGE < items.length; q++) loading.add(q);
        grid.setTotal(items.length);
        setText(count, items.length + (items.length === 1 ? ' title' : ' titles'));
        grid.focusIndex(0);
        return;
      }
      const { total, items: got } = await serverOf(hub).page(hub.key, p * PAGE, PAGE);
      if (!alive || g !== gen) return;
      got.forEach((m, i) => { items[p * PAGE + i] = m; });
      if (grid.total !== total) {
        grid.setTotal(total);
        setText(count, total + (total === 1 ? ' item' : ' items'));
      } else {
        grid.refresh();
      }
      if (p === 0) grid.focusIndex(grid.index);
    } catch (e) {
      if (g !== gen) return;
      loading.delete(p);
      error('hub page failed', e);
      if (!items.length) setText(count, 'Couldn\'t load this list.');
    }
  }
  loadPage(0);

  function reload() {
    gen++;
    items = [];
    loading = new Set();
    grid.setTotal(0);
    loadPage(0);
  }

  // Copies, so each tile sees a new item and fills it again.
  function redraw() {
    items = items.map(x => Object.assign({}, x));
    grid.refresh();
  }

  return {
    el,
    name: 'hub',
    get alive() { return alive; },
    redraw,
    reload,
    onShow() { ambience.restore(); if (topBar) topBar.show(); grid.refresh(); },
    onKey(action) {
      if (inBar) {
        if (topBar.onKey(action)) return true;
        if (topBar.isSide && (action === 'right' || action === 'back')) { inBar = false; renderTools(); return true; }
        if (topBar.isSide && action === 'up') { inBar = false; inTabs = !!libTabs; inTools = !libTabs && !!tools.length; renderTools(); return true; }
        if (topBar.isSide && action === 'down') { inBar = false; inTabs = false; inTools = false; renderTools(); return true; }
        if (!topBar.isSide && action === 'down') { inBar = false; inTabs = true; renderTools(); return true; }
        return action !== 'back';
      }
      if (inTabs) {
        if (action === 'up' && topBar && !topBar.isSide) { inTabs = false; inBar = true; renderTools(); return true; }
        if (action === 'down') { inTabs = false; renderTools(); return true; }
        if (action === 'back') return false;
        return libTabs.onKey(action);
      }
      if (inTools) {
        switch (action) {
          case 'left':
            if (toolIndex === 0 && libTabs) { inTools = false; inTabs = true; renderTools(true); return true; }
            if (toolIndex === 0 && topBar && topBar.isSide) { inTools = false; inBar = true; renderTools(); return true; }
            if (toolIndex === 0) return false; // unused: the app's own left bar takes it
            toolIndex = Math.max(0, toolIndex - 1); renderTools(); return true;
          case 'right': toolIndex = Math.min(tools.length - 1, toolIndex + 1); renderTools(); return true;
          case 'down': case 'back': inTools = false; renderTools(); return true;
          case 'enter': tools[toolIndex].run({ reload, refresh: refreshTools, el: toolEls[toolIndex] }); return true;
          case 'up':
            if (topBar && !topBar.isSide) { inTools = false; inBar = true; renderTools(); return true; }
            return false;
        }
        return true;
      }
      const item = grid.current();
      switch (action) {
        case 'left':
          if (grid.move(-1, 0)) return true;
          if (!topBar || !topBar.isSide) return false; // unused: the app's own left bar takes it
          inBar = true; renderTools(); return true;
        case 'right': grid.move(1, 0); return true;
        case 'up':
          if (grid.index < grid.cols && (tools.length || libTabs)) {
            if (libTabs) inTabs = true; else inTools = true;
            renderTools(); return true;
          }
          if (grid.index < grid.cols) return false;
          grid.move(0, -1); return true;
        case 'down': grid.move(0, 1); return true;
        case 'enter': grid.select(); return true;
        case 'play': case 'playpause': if (item && play) play(item); return true;
        case 'menu': if (item && menu) menu(item, reload, grid.currentEl()); return true;
      }
      return false;
    },
    destroy() { alive = false; if (topBar) topBar.destroy(); },
  };
}

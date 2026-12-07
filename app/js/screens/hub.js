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

const PAGE = 60;

// hub: { title, key }; select(item) and menu(item) as the row had them.
// Or hub.loadAll(): the whole list at once (a library merged across servers).
// tools: buttons above the grid (▲ from the top row), [{ icon, label, run }];
// label can be a function, read again by refresh(). run({ reload, refresh, el }):
// reload refetches the list (after a removal), el is the button.
// menu(item, reload) likewise.
export function HubScreen(hub, { select, menu, play, tools = [] }) {
  const el = h('div', 'screen library hub-page');
  const ambience = useAmbience();
  const head = h('header', 'lib-head', el);
  h('h1', 'lib-title', head).textContent = hub.title;
  const count = h('div', 'lib-count', head);
  const toolsEl = h('div', 'lib-tools', head);
  const focusInfo = h('div', 'lib-focus', el);
  let items = [];
  let loading = new Set();
  let alive = true;
  let inTools = false;
  let toolIndex = 0;
  const labelOf = t => (typeof t.label === 'function' ? t.label() : t.label);
  const toolEls = tools.map(t => {
    const b = h('div', 'btn btn-sm', toolsEl);
    b.innerHTML = t.icon || '';
    b.labelEl = h('span', '', b);
    b.labelEl.textContent = labelOf(t);
    return b;
  });
  function refreshTools() {
    tools.forEach((t, i) => { toolEls[i].labelEl.textContent = labelOf(t); });
  }
  function renderTools() {
    toggleClass(el, 'in-tools', inTools);
    toolEls.forEach((b, i) => toggleClass(b, 'focus', inTools && i === toolIndex));
  }

  const cols = pref('libraryDensity') || 7;
  const gapX = SPACING[pref('gridSpacing')] || SPACING.normal;
  const w = Math.floor((W - 64 - 80 - gapX * (cols - 1)) / cols); // as in library.js
  const grid = new Grid({
    cols, kind: 'grid', size: { w, h: Math.round(w * 1.5) }, gapX, gapY: Math.round(gapX * 0.7), captionH: 70,
    top: 200, height: H - 200,
    getItem: i => items[i],
    onFocus: item => {
      if (!item) { setText(focusInfo, ''); return; }
      const name = item.type === 'episode' ? item.grandparentTitle + ' · ' + item.title
        : item.type === 'season' ? item.parentTitle + ' · ' + item.title : item.title;
      setText(focusInfo, name + '   ' + metaLine(item));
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

  return {
    el,
    name: 'hub',
    onShow() { ambience.restore(); grid.refresh(); },
    onKey(action) {
      if (inTools) {
        switch (action) {
          case 'left': toolIndex = Math.max(0, toolIndex - 1); renderTools(); return true;
          case 'right': toolIndex = Math.min(tools.length - 1, toolIndex + 1); renderTools(); return true;
          case 'down': case 'back': inTools = false; renderTools(); return true;
          case 'enter': tools[toolIndex].run({ reload, refresh: refreshTools, el: toolEls[toolIndex] }); return true;
          case 'up': return false; // the Home button
        }
        return true;
      }
      const item = grid.current();
      switch (action) {
        case 'left': grid.move(-1, 0); return true;
        case 'right': grid.move(1, 0); return true;
        case 'up':
          if (grid.index < grid.cols && tools.length) { inTools = true; renderTools(); return true; }
          if (grid.index < grid.cols) return false;
          grid.move(0, -1); return true;
        case 'down': grid.move(0, 1); return true;
        case 'enter': grid.select(); return true;
        case 'play': case 'playpause': if (item && play) play(item); return true;
        case 'menu': if (item && menu) menu(item, reload); return true;
      }
      return false;
    },
    destroy() { alive = false; },
  };
}

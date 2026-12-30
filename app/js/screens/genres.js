// A library's genres as tiles, each with artwork from one of its titles.
// OK opens the library filtered to that genre.
import { h, setText, toggleClass } from '../util/dom.js';
import { useAmbience } from '../ui/backdrop.js';
import { Grid } from '../ui/grid.js';
import { H, W } from '../util/screen.js';
import { pref, SPACING } from '../util/prefs.js';
import { serverOf } from '../session.js';
import { sectionLabel } from '../plex/shared.js';
import { error } from '../util/log.js';
import { LibTabs, takeTabsFocus } from '../ui/libtabs.js';
import { TopNav, sectionBarId } from '../ui/topnav.js';
import { setFocusLine } from '../ui/focusline.js';

// tabs: the library's tabs across the top (ui/libtabs.js).
export function GenresScreen(section, { onPick, tabs: withTabs = false }) {
  const el = h('div', 'screen library genres');
  const ambience = useAmbience();
  const topBar = withTabs ? TopNav(el, { current: sectionBarId(section) }) : null;
  if (topBar) el.classList.add('has-bar');
  const head = h('header', 'lib-head' + (topBar ? ' under-bar' : ''), el);
  const libTabs = withTabs ? LibTabs(head, section, 'genres', {
    onLeft: () => { if (topBar && topBar.isSide) { setTabs(false); setBar(true); } },
  }) : null;
  if (topBar) topBar.load();
  if (!libTabs) h('h1', 'lib-title', head).textContent = sectionLabel(section) + ' · Genres';
  let inTabs = !!(libTabs && takeTabsFocus());
  let inBar = false;
  const setTabs = on => { inTabs = on; libTabs.setActive(on); toggleClass(el, 'in-tools', on || inBar); };
  const setBar = on => { inBar = on; if (topBar) topBar.focus(on); toggleClass(el, 'in-tools', on || inTabs); };
  if (inTabs) setTabs(true);
  const toolsEl = h('div', 'lib-tools', head);
  const count = h('div', 'lib-count', libTabs ? toolsEl : head);
  const focusInfo = h('div', 'lib-focus', el);
  const type = section.type === 'artist' ? 8 : section.type === 'show' ? 2 : 1;
  const noun = section.type === 'artist' ? 'artists' : section.type === 'show' ? 'shows' : 'movies';
  let genres = [];
  let alive = true;

  function showFocus(g) {
    if (!g) { setFocusLine(focusInfo, ''); return; }
    setFocusLine(focusInfo, g.title, g.total != null ? g.total + ' ' + noun : '');
  }

  // Five tiles across the width between the 102px margins, with the library's gap.
  const cols = 5;
  const gapX = SPACING[pref('gridSpacing')] || SPACING.normal;
  const w = Math.floor((W - 204 - gapX * (cols - 1)) / cols);
  const gridTop = 200;
  const grid = new Grid({
    cols, kind: 'wide', size: { w, h: Math.round(w * 9 / 16) }, gapX, top: gridTop, height: H - gridTop,
    getItem: i => genres[i],
    onFocus: g => showFocus(g),
    onSelect: g => onPick({ key: 'genre', value: g.key, label: g.title }),
  });
  el.appendChild(grid.el);

  async function load() {
    const server = serverOf(section);
    try {
      const mc = await server.get('/library/sections/' + section.key + '/genre', { type });
      if (!alive) return;
      genres = (mc.Directory || []).map(d => ({ type: 'genre', key: d.key, title: d.title, sub: '' }));
      setText(count, genres.length + ' genres');
      grid.setTotal(genres.length);
      if (genres[0]) showFocus(genres[0]);
      // A random title's backdrop + total item count for each genre, filled in
      // as they arrive: a few requests at a time, cached, redrawn in batches.
      let next = 0;
      let redraw = 0;
      const fill = async () => {
        while (alive && next < genres.length) {
          const i = next++;
          const g = genres[i];
          try {
            const r = await server.get('/library/sections/' + section.key + '/all', { type, genre: g.key, sort: 'random', 'X-Plex-Container-Size': 1, excludeFields: 'summary' }, { maxAge: 300000 });
            const m = (r.Metadata || [])[0];
            if (!alive) continue;
            const total = r.totalSize != null ? r.totalSize : r.size;
            // A new object: the grid only redraws tiles whose item changed.
            genres[i] = Object.assign({}, g, { art: m ? (m.art || m.thumb) : g.art, total });
            if (i === grid.index) showFocus(genres[i]);
            if (!redraw) redraw = setTimeout(() => { redraw = 0; if (alive) grid.refresh(); }, 100);
          } catch (e) { /* no artwork for this one */ }
        }
      };
      for (let w = 0; w < 4; w++) fill();
    } catch (e) {
      error('genres failed', e);
      setText(count, 'Couldn\'t load genres.');
    }
  }
  load();

  return {
    el,
    name: 'genres',
    onShow() { ambience.restore(); if (topBar) topBar.show(); },
    onKey(action) {
      if (inBar) {
        if (topBar.onKey(action)) return true;
        if (topBar.isSide && (action === 'right' || action === 'back')) { setBar(false); return true; }
        if (topBar.isSide && action === 'up') { setBar(false); if (libTabs) setTabs(true); return true; }
        if (topBar.isSide && action === 'down') { setBar(false); setTabs(false); return true; }
        if (!topBar.isSide && action === 'down') { setBar(false); setTabs(true); return true; }
        return action !== 'back';
      }
      if (inTabs) {
        if (action === 'back') return false;
        if (action === 'up' && topBar && !topBar.isSide) { setTabs(false); setBar(true); return true; }
        if (action === 'down') { setTabs(false); return true; }
        return libTabs.onKey(action);
      }
      switch (action) {
        case 'left':
          if (grid.move(-1, 0)) return true;
          if (!topBar || !topBar.isSide) return false; // unused: the app's own left bar takes it
          setBar(true); return true;
        case 'right': grid.move(1, 0); return true;
        case 'up':
          if (grid.index < grid.cols) { if (libTabs) { setTabs(true); return true; } return false; }
          grid.move(0, -1); return true;
        case 'down': grid.move(0, 1); return true;
        case 'enter': grid.select(); return true;
      }
      return false;
    },
    destroy() { alive = false; if (topBar) topBar.destroy(); },
  };
}

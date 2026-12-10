// A library's genres as tiles, each with artwork from one of its titles.
// OK opens the library filtered to that genre.
import { h, setText, toggleClass } from '../util/dom.js';
import { useAmbience } from '../ui/backdrop.js';
import { Grid } from '../ui/grid.js';
import { H } from '../util/screen.js';
import { serverOf } from '../session.js';
import { sectionLabel } from '../plex/shared.js';
import { error } from '../util/log.js';
import { LibTabs } from '../ui/libtabs.js';
import { TopNav, sectionBarId } from '../ui/topnav.js';

// tabs: the library's tabs across the top (ui/libtabs.js).
export function GenresScreen(section, { onPick, tabs: withTabs = false }) {
  const el = h('div', 'screen library genres');
  const ambience = useAmbience();
  const topBar = withTabs ? TopNav(el, { current: sectionBarId(section) }) : null;
  if (topBar) el.classList.add('has-bar');
  const head = h('header', 'lib-head' + (topBar ? ' under-bar' : ''), el);
  const libTabs = withTabs ? LibTabs(head, section, 'genres') : null;
  if (topBar) topBar.load();
  if (!libTabs) h('h1', 'lib-title', head).textContent = sectionLabel(section) + ' · Genres';
  let inTabs = false;
  let inBar = false;
  const setTabs = on => { inTabs = on; libTabs.setActive(on); toggleClass(el, 'in-tools', on || inBar); };
  const setBar = on => { inBar = on; if (topBar) topBar.focus(on); toggleClass(el, 'in-tools', on || inTabs); };
  const count = h('div', 'lib-count', head);
  const type = section.type === 'artist' ? 8 : section.type === 'show' ? 2 : 1;
  let genres = [];
  let alive = true;

  const gridTop = 200;
  const grid = new Grid({
    cols: 4, kind: 'wide', top: gridTop, height: H - gridTop,
    getItem: i => genres[i],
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
      // A random title's backdrop for each genre, filled in as they arrive:
      // a few requests at a time, cached for a while, redrawn in batches.
      let next = 0;
      let redraw = 0;
      const fill = async () => {
        while (alive && next < genres.length) {
          const i = next++;
          const g = genres[i];
          try {
            const r = await server.get('/library/sections/' + section.key + '/all', { type, genre: g.key, sort: 'random', 'X-Plex-Container-Size': 1, excludeFields: 'summary' }, { maxAge: 300000 });
            const m = (r.Metadata || [])[0];
            if (!alive || !m) continue;
            // A new object: the grid only redraws tiles whose item changed.
            genres[i] = Object.assign({}, g, { art: m.art || m.thumb });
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
        if (action === 'down') { setBar(false); setTabs(true); return true; }
        return action !== 'back';
      }
      if (inTabs) {
        if (action === 'back') return false;
        if (action === 'up' && topBar) { setTabs(false); setBar(true); return true; }
        if (action === 'down') { setTabs(false); return true; }
        return libTabs.onKey(action);
      }
      switch (action) {
        case 'left': grid.move(-1, 0); return true;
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

// A library's tabs, as Plex's own apps: Recommended · Library · Collections ·
// Genres across the top, after the library's icon. ▲ from a page's first
// row (or the grid's toolbar) reaches them, ◀▶ move along, OK switches in
// place (router.replace), so Back still goes to where the library was
// opened from. Settings → Library → Opens on picks the first one.
import { h, toggleClass } from '../util/dom.js';
import * as icons from './icons.js';
import * as router from '../router.js';
import { libraryTab } from '../nav.js';

export const TABS = { recommended: 'Recommended', library: 'Library', collections: 'Collections', genres: 'Genres' };
const ORDER = Object.keys(TABS);

// head: where they go (a .lib-head); current: the tab this page is;
// onRight: ▶ past Genres (the library's toolbar, on the same row).
export function LibTabs(head, section, current, { onRight = null } = {}) {
  const icon = h('div', 'lib-title lib-icon', head);
  icon.innerHTML = section.type === 'show' ? icons.tv : icons.film;
  head.classList.add('lib-head-icon');
  const el = h('div', 'lib-tabs', head);
  const tabs = ORDER.map(id => {
    const t = h('div', 'lib-tab', el);
    t.textContent = TABS[id];
    toggleClass(t, 'current', id === current);
    return t;
  });
  let index = ORDER.indexOf(current);
  let active = false;

  function render() {
    tabs.forEach((t, i) => toggleClass(t, 'focus', active && i === index));
  }

  return {
    el,
    get active() { return active; },
    // last: coming back from the toolbar, onto Genres.
    setActive(on, last) {
      active = on;
      index = on && last ? ORDER.length - 1 : ORDER.indexOf(current);
      render();
    },
    // The keys while they have the focus; false lets ▲ reach the Home button.
    onKey(action) {
      switch (action) {
        case 'left': index = Math.max(0, index - 1); render(); return true;
        case 'right':
          if (index === ORDER.length - 1) { if (onRight) onRight(); return true; }
          index++; render(); return true;
        case 'enter':
          if (ORDER[index] !== current) router.replace(libraryTab(section, ORDER[index]));
          return true;
        case 'up': return false;
      }
      return true;
    },
  };
}

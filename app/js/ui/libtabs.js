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
const VIDEO_ORDER = Object.keys(TABS);
const MUSIC_TABS = { recommended: 'Recommended', library: 'Library', genres: 'Genres', playlists: 'Playlists' };
const MUSIC_ORDER = Object.keys(MUSIC_TABS);

let keepFocus = false;
export function takeTabsFocus() { const v = keepFocus; keepFocus = false; return v; }

// head: where they go (a .lib-head); current: the tab this page is;
// onLeft: ◀ past the first tab (the left menu rail, when Menu bar is Left);
// onRight: ▶ past the last tab (the library's toolbar, on the same row).
export function LibTabs(head, section, current, { onLeft = null, onRight = null } = {}) {
  const music = section.type === 'artist';
  const labels = music ? MUSIC_TABS : TABS;
  const order = music ? MUSIC_ORDER : VIDEO_ORDER;
  const icon = h('div', 'lib-title lib-icon', head);
  icon.innerHTML = music ? icons.music : section.type === 'show' ? icons.tv : icons.film;
  head.classList.add('lib-head-icon');
  const el = h('div', 'lib-tabs', head);
  const tabs = order.map(id => {
    const t = h('div', 'lib-tab', el);
    t.textContent = labels[id];
    toggleClass(t, 'current', id === current);
    return t;
  });
  let index = Math.max(0, order.indexOf(current));
  let active = false;

  function render() {
    tabs.forEach((t, i) => toggleClass(t, 'focus', active && i === index));
  }

  return {
    el,
    get active() { return active; },
    // last: coming back from the toolbar, onto the last tab.
    setActive(on, last) {
      active = on;
      index = on && last ? order.length - 1 : Math.max(0, order.indexOf(current));
      render();
    },
    // The keys while they have the focus.
    onKey(action) {
      switch (action) {
        case 'left':
          if (index === 0) { if (onLeft) onLeft(); return true; }
          index--;
          keepFocus = true;
          router.replace(libraryTab(section, order[index]));
          return true;
        case 'right':
          if (index === order.length - 1) { if (onRight) onRight(); return true; }
          index++;
          keepFocus = true;
          router.replace(libraryTab(section, order[index]));
          return true;
        case 'enter':
          if (order[index] !== current) router.replace(libraryTab(section, order[index]));
          return true;
        case 'up': return false;
      }
      return true;
    },
  };
}

// Change poster / Change background (the admin's), as on Velox for Apple TV:
// the posters or backgrounds Plex has for a title, from its agents and your
// own files, as a row with the one in use first. OK uses the focused one,
// for everyone on the server; Back leaves it as it was.
import { h, setText } from '../util/dom.js';
import { Row } from '../ui/row.js';
import { session } from '../session.js';
import { error } from '../util/log.js';
import * as router from '../router.js';

// Where it's from, in a word.
function source(a) {
  const p = String(a.provider || a.ratingKey || '').toLowerCase();
  if (/upload|local/.test(p) || /^(file|media)/.test(p)) return 'Your files';
  if (/themoviedb|tmdb/.test(p)) return 'TMDB';
  if (/tvdb/.test(p)) return 'TheTVDB';
  if (/fanart/.test(p)) return 'fanart.tv';
  if (/imdb/.test(p)) return 'IMDb';
  return 'Plex';
}

// kind: 'poster' or 'background'. onDone runs after a change.
export function ArtworkScreen(item, kind, { onDone } = {}) {
  const poster = kind === 'poster';
  const el = h('div', 'screen artwork');
  const head = h('div', 'art-head', el);
  h('h1', 'art-title', head).textContent = poster ? 'Change poster' : 'Change background';
  const sub = h('div', 'art-sub', head);
  const rowWrap = h('div', 'art-row', el);
  const status = h('div', 'art-status', el);
  const info = h('div', 'art-info', el);
  const infoSource = h('div', 'art-source', info);
  const infoHint = h('div', 'art-hint', info);
  const size = poster ? { w: 240, h: 360 } : { w: 480, h: 270 };
  info.style.top = (230 + size.h + 110) + 'px';
  const name = item.type === 'season' ? (item.parentTitle || '') + '  ·  ' + (item.title || '') : item.title || '';
  setText(sub, name);
  setText(status, 'Loading…');

  let list = [];
  let row = null;
  let busy = false;
  let alive = true;

  function showInfo(a) {
    if (!a) return;
    setText(infoSource, (a.selected ? 'In use   ·   ' : '') + source(a));
    setText(infoHint, busy ? 'Changing…' : a.selected ? 'Back keeps it' : 'OK to use this one, for everyone on the server');
    infoHint.classList.toggle('art-act', !a.selected && !busy);
  }

  async function load() {
    try {
      const all = await session.server.artwork(item.ratingKey, poster ? 'posters' : 'arts');
      if (!alive) return;
      // The one in use first.
      list = all.filter(a => a.selected).concat(all.filter(a => !a.selected));
      if (!list.length) { setText(status, 'Plex has no other ' + (poster ? 'posters' : 'backgrounds') + ' for this.'); return; }
      setText(status, '');
      setText(sub, name + '  ·  ' + list.length + ' to choose from');
      // As tiles: a poster row draws thumb, a wide row art.
      const items = list.map((a, i) => ({ ratingKey: 'art:' + i, type: 'artwork', title: source(a), thumb: a.thumb || a.key, art: a.thumb || a.key, artwork: a }));
      row = new Row({ kind: poster ? 'poster' : 'wide', size, items, onFocus: it => showInfo(it && it.artwork), onSelect: it => choose(it.artwork) });
      rowWrap.appendChild(row.el);
      row.setActive(true);
      showInfo(list[0]);
    } catch (e) {
      error('artwork failed', e);
      if (alive) setText(status, 'Couldn\'t load them.');
    }
  }

  async function choose(a) {
    if (busy) return;
    if (a.selected) { router.back(); return; }
    busy = true;
    showInfo(a);
    try {
      await session.server.setArtwork(item.ratingKey, poster ? 'poster' : 'art', a);
      session.server.invalidate();
      router.back();
      if (onDone) {
        onDone();
        // A poster from TMDB or fanart.tv: Plex may still be fetching it as
        // the page reloads, so it loads again a few seconds on.
        setTimeout(() => { session.server.invalidate(); onDone(); }, 4000);
      }
    } catch (e) {
      error('set artwork failed', e);
      busy = false;
      if (alive) { showInfo(a); setText(infoHint, 'Couldn\'t change it: ' + e.message); }
    }
  }

  load();

  return {
    el,
    name: 'artwork',
    onKey(action) {
      if (!row) return action !== 'back' && action !== 'up';
      switch (action) {
        case 'left': row.move(-1); return true;
        case 'right': row.move(1); return true;
        case 'enter': row.select(); return true;
        case 'up': return false; // the Home button
        case 'back': return false;
      }
      return true;
    },
    destroy() { alive = false; },
  };
}

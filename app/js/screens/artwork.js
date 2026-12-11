// Change poster / Change background (the admin's):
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

// kind: 'poster', 'background', or 'logo'. onDone runs after a change.
export function ArtworkScreen(item, kind, { onDone } = {}) {
  const poster = kind === 'poster';
  const logo = kind === 'logo';
  const el = h('div', 'screen artwork' + (logo ? ' artwork-logo' : ''));
  const head = h('div', 'art-head', el);
  const isMusic = item.type === 'artist' || item.type === 'album';
  const posterTitle = item.type === 'album' ? 'Change album art' : item.type === 'artist' ? 'Change artist photo' : 'Change poster';
  h('h1', 'art-title', head).textContent = poster ? posterTitle : logo ? 'Change logo' : 'Change background';
  const sub = h('div', 'art-sub', head);
  const rowWrap = h('div', 'art-row', el);
  const status = h('div', 'art-status', el);
  const info = h('div', 'art-info', el);
  const infoSource = h('div', 'art-source', info);
  const infoHint = h('div', 'art-hint', info);
  const size = poster ? (isMusic ? { w: 300, h: 300 } : { w: 240, h: 360 }) : logo ? { w: 480, h: 200 } : { w: 480, h: 270 };
  info.style.top = (230 + size.h + 110) + 'px';
  const name = (item.type === 'season' || item.type === 'album') ? (item.parentTitle || '') + '  ·  ' + (item.title || '') : item.title || '';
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
      const all = await session.server.artwork(item.ratingKey, poster ? 'posters' : logo ? 'clearLogos' : 'arts');
      if (!alive) return;
      // The one in use first.
      list = all.filter(a => a.selected).concat(all.filter(a => !a.selected));
      if (!list.length) { setText(status, 'Plex has no other ' + (poster ? 'posters' : logo ? 'logos' : 'backgrounds') + ' for this.'); return; }
      setText(status, '');
      setText(sub, name + '  ·  ' + list.length + ' to choose from');
      // As tiles: a poster row draws thumb, a wide row art.
      const items = list.map((a, i) => ({ ratingKey: 'art:' + i, type: 'artwork', title: source(a), thumb: a.thumb || a.key, art: a.thumb || a.key, png: logo, artwork: a }));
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
      const which = poster ? 'poster' : logo ? 'clearLogo' : 'art';
      const bustKind = poster ? 'thumb' : logo ? 'clearLogo' : 'art';
      session.server.bustArtwork(item.ratingKey, bustKind);
      const newPath = await session.server.setArtwork(item.ratingKey, which, a);
      session.server.invalidate();
      const fresh = await session.server.metadata(item.ratingKey).catch(() => null);
      const updated = {};
      if (fresh) {
        if (poster && fresh.thumb) { item.thumb = fresh.thumb; updated.thumb = fresh.thumb; }
        if (!poster && !logo && fresh.art) { item.art = fresh.art; updated.art = fresh.art; }
        if (logo && fresh.Image) item.Image = fresh.Image;
        if (!poster && !logo && fresh.UltraBlurColors) item.UltraBlurColors = fresh.UltraBlurColors;
      } else if (typeof newPath === 'string' && newPath.trim().startsWith('/')) {
        const clean = newPath.trim();
        if (poster) { item.thumb = clean; updated.thumb = clean; }
        else if (!logo) { item.art = clean; updated.art = clean; }
      }
      session.server.bustArtwork(item.ratingKey, bustKind, updated);
      router.back();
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
        case 'up': return false;
        case 'back': return false;
      }
      return true;
    },
    destroy() { alive = false; },
  };
}

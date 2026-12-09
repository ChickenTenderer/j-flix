// A titled page of rows, e.g. a library's Recommended page (its own hubs).
import { h, setText, setTransform, fitText, toggleClass } from '../util/dom.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { showLogo } from '../ui/logo.js';
import { renderRatings } from '../ui/ratings.js';
import { spoiler, spoilerTitle } from '../ui/tile.js';
import { blurSummary } from '../ui/spoilertext.js';
import { metaLine } from '../util/format.js';
import { isFast } from '../input.js';
import { serverOf } from '../session.js';
import { clearLogo, heroArtPath } from './home.js';
import { Row } from '../ui/row.js';
import { openItem, playItem, itemMenu } from '../nav.js';
import { error } from '../util/log.js';
import { LibTabs } from '../ui/libtabs.js';
import { slimHub } from '../util/shelves.js';
import * as store from '../util/store.js';
import { stepDetails, stepLeft, DETAILS_H } from '../ui/stepinfo.js';

const TOP = 200;
const HERO_TOP = 600; // as Home's rows

// load(): Promise<[{ title, items, wide?, continueWatching?, onSelect?, onMenu? }]>
// tabs: a library (section) whose tabs go across the top instead of the
// title, tab the one this page is (ui/libtabs.js).
// hero: laid out as Home, the focused title's details and backdrop above the
// rows (a library's Recommended).
// cache: a store key to keep the rows under and show them from at once (below).
export function RowsScreen(title, load, { tabs: tabSection = null, tab = null, hero: withHero = false, cache = '' } = {}) {
  const el = h('div', 'screen rows-page' + (withHero ? ' rows-hero' : ''));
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

  // The focused title, as Home shows it.
  function showHero(item) {
    if (!item || item === heroItem) return;
    heroItem = item;
    const server = serverOf(item);
    const logoPath = clearLogo(item);
    showLogo(heroLogo, heroTitle, logoPath ? server.image(logoPath, 640, 200, { format: 'png' }) : '',
      item.type === 'episode' ? item.grandparentTitle : item.title, () => fitText(heroTitle, 64, 40));
    const which = item.type === 'episode' && !spoilerTitle(item) ? item.title || '' : '';
    const rest = metaLine(item, { score: false });
    setText(heroMeta, which && rest ? which + '  ·  ' + rest : which || rest);
    renderRatings(heroRatings, item);
    setText(heroSummary, item.summary || '');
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
  }
  function onFocusItem(it) {
    if (!it) return;
    if (!withHero) { ambience.set(it.UltraBlurColors); return; }
    clearTimeout(heroTimer);
    heroTimer = setTimeout(() => showHero(it), isFast() ? 160 : 60);
  }
  const libTabs = tabSection ? LibTabs(h('header', 'lib-head', el), tabSection, tab) : null;
  const titleEl = libTabs ? null : h('h1', 'lib-title rows-title', el);
  if (titleEl) titleEl.textContent = title;
  let inTabs = false;
  const status = h('div', 'rows-status', el);
  const clip = h('div', 'rows-clip', el);
  // With the hero the clip is the whole screen: rows above the focused one
  // go on up past its details and off the top (ui/stepinfo.js).
  const base = withHero ? HERO_TOP : 0;
  clip.style.top = (withHero ? 0 : TOP) + 'px';
  const body = h('div', 'rows-body', clip);
  let rows = [];
  let rowIndex = 0;
  let alive = true;

  function render() {
    if (libTabs) libTabs.setActive(inTabs);
    if (art && inTabs) { art.stopTrailer(); heroItem = null; }
    rows.forEach((r, i) => {
      r.setActive(!inTabs && i === rowIndex);
      toggleClass(r.el, 'row-far', Math.abs(i - rowIndex) > 2);
    });
    const row = rows[rowIndex];
    if (row && !inTabs) onFocusItem(row.current());
    if (withHero) rows.forEach((r, i) => { toggleClass(r.el, 'above', i < rowIndex); setTransform(r.el, i < rowIndex ? 'translateY(' + (-DETAILS_H) + 'px)' : ''); });
    setTransform(body, 'translateY(' + (base - (row && rowIndex > 0 ? row.top : 0)) + 'px)');
  }

  // groups → rows. A list the same shape as the rows already up (same titles,
  // same kinds) only swaps their items, keeping focus; anything else builds
  // the rows afresh.
  function show(groups) {
    groups = groups.filter(g => g.items.length);
    const same = rows.length && groups.length === rows.length
      && groups.every((g, i) => rows[i].title === g.title && rows[i].kind === (g.wide ? 'wide' : 'poster'));
    if (same) {
      groups.forEach((g, i) => {
        const cur = i === rowIndex && rows[i].current();
        rows[i].setItems(g.items, cur ? cur.ratingKey : null);
      });
      render();
      return;
    }
    rows.forEach(r => { if (r.el.parentNode) r.el.parentNode.removeChild(r.el); });
    rows = [];
    let y = 0;
    groups.forEach(g => {
      const kind = g.wide ? 'wide' : 'poster';
      const row = new Row({
        title: g.title, kind, caption: true, items: g.items,
        onFocus: onFocusItem, onSelect: g.onSelect || openItem,
      });
      row.title = g.title;
      row.kind = kind;
      // Whatever the menu changes (progress cleared, marked watched…), the
      // rows are asked for again, as Home does.
      row.onMenu = g.onMenu || (it => itemMenu(it, { continueWatching: !!g.continueWatching, onChange: refresh }));
      row.onPlay = g.onPlay || playItem;
      row.top = y;
      row.el.style.top = y + 'px';
      y += row.height + 20;
      body.appendChild(row.el);
      rows.push(row);
    });
    rowIndex = Math.min(rowIndex, Math.max(0, rows.length - 1));
    setText(status, rows.length ? '' : 'Nothing here.');
    // The rows land in place: without this they would slide down from the
    // top to where they sit (below the details, with the hero).
    el.classList.add('settling');
    render();
    void el.offsetHeight; // laid out without transitions before they're back
    el.classList.remove('settling');
  }

  // cache: the last rows are kept under this key and shown at once next time,
  // while the server is asked again (as Home does). Only for pages whose
  // groups are plain lists (no onSelect and so on).
  const cached = cache && store.get(cache);
  if (cached && cached.length) show(cached.map(g => ({ title: g.title, wide: g.wide, continueWatching: g.continueWatching, items: g.items })));

  function refresh() {
    load().then(groups => {
      if (!alive) return;
      show(groups);
      if (cache) store.set(cache, groups.filter(g => g.items.length).map(g => ({ title: g.title, wide: !!g.wide, continueWatching: !!g.continueWatching, items: slimHub({ Metadata: g.items }).Metadata })));
    }, e => {
      error('rows page failed', e);
      if (!rows.length) setText(status, 'Couldn\'t load this page.');
    });
  }
  refresh();

  return {
    el,
    name: 'rows',
    onShow() {
      ambience.restore();
      if (titleEl) fitText(titleEl, 58, 36);
      if (art && !inTabs && rows[rowIndex]) art.playTrailer(rows[rowIndex].current());
    },
    onHide() { if (art) art.stopTrailer(); },
    onKey(action) {
      if (inTabs) {
        if ((action === 'down' || action === 'back') && rows.length) { inTabs = false; render(); return true; }
        return libTabs.onKey(action);
      }
      const row = rows[rowIndex];
      if (!row) {
        if (action === 'up' && libTabs) { inTabs = true; render(); return true; }
        return false;
      }
      switch (action) {
        case 'up':
          if (rowIndex > 0) { if (info) { const d = row.top - rows[rowIndex - 1].top; stepDetails(info, d, -(d + DETAILS_H)); } rowIndex--; render(); return true; }
          if (libTabs) { inTabs = true; render(); return true; }
          return false; // the Home button
        case 'down': if (rowIndex < rows.length - 1) { if (info) { const d = rows[rowIndex + 1].top - row.top; stepDetails(info, -(d + DETAILS_H), d); } rowIndex++; render(); } return true;
        case 'left': row.move(-1); return true;
        case 'right': row.move(1); return true;
        case 'enter': row.select(); return true;
        case 'play': case 'playpause': if (row.current()) row.onPlay(row.current()); return true;
        case 'menu': if (row.current()) row.onMenu(row.current()); return true;
        case 'back':
          if (rowIndex > 0 || row.index > 0) { rowIndex = 0; rows.forEach(r => r.focusIndex(0)); render(); return true; }
          return false;
      }
      return false;
    },
    destroy() { alive = false; clearTimeout(heroTimer); clearTimeout(artTimer); if (art) art.destroy(); },
  };
}

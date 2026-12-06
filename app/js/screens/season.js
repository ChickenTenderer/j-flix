// A season's own page, like the official app: poster, show and season title,
// Resume / Play season / Shuffle / Watched, and the episodes in a grid below.
// ▼ from the buttons slides the grid up.
import { addClock } from '../ui/clock.js';
import { h, setText, setTransform, toggleClass, fitText } from '../util/dom.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { Grid } from '../ui/grid.js';
import { H } from '../util/screen.js';
import { session, serverOf } from '../session.js';
import { clock, episodeLabel } from '../util/format.js';
import * as icons from '../ui/icons.js';
import * as router from '../router.js';
import { playItem, playEpisodes, itemMenu, selectEpisode } from '../nav.js';
import { DetailScreen } from './detail.js';
import { error } from '../util/log.js';
import { playTheme, leaveTheme } from '../ui/themeMusic.js';
import { missing as missingIn, merged } from '../plex/discover.js';
import { enabled as seerrEnabled } from '../plex/seerr.js';
import { openRequest, requestLabel } from '../ui/request.js';
import { onTitleChange } from '../plex/events.js';
import { hidesWatched, isWatched } from '../util/prefs.js';
import { fixStills } from '../plex/stills.js';

const GRID_TOP = 680;   // where the grid starts below the header
const SLIDE = 500;      // how far everything slides up when the grid is focused

export function SeasonScreen(initial) {
  const el = h('div', 'screen detail season');
  // All of it is someone else's (its episodes, its related titles): no dot on each tile.
  if (serverOf(initial) !== session.server) el.classList.add('shared-lib');
  const ambience = useAmbience(initial.UltraBlurColors);
  const art = new HeroArt(el, 'hero-art detail-art');
  const body = h('div', 'season-body', el);
  const pageClock = addClock(el, { page: true }); // Settings → Appearance → Clock on detail pages
  const poster = h('img', 'season-poster', body);
  poster.alt = '';
  const head = h('div', 'season-head', body);
  const title = h('h1', 'detail-title', head);
  const sub = h('div', 'season-sub', head);
  const meta = h('div', 'detail-meta', head);
  const summary = h('p', 'detail-summary season-summary', head);
  const buttonsEl = h('div', 'detail-buttons', head);
  const count = h('h2', 'season-count', body);

  let season = initial;
  // Everything on this page comes from the server the season is on.
  const srv = serverOf(initial);
  let episodes = [];   // the grid: the library's episodes with missing ones in their places
  let gaps = [];       // the missing ones (Settings → Appearance → Missing seasons and episodes)
  let mine = [];       // the library's episodes, watched ones too
  const have = () => mine;
  let buttons = [];
  let buttonIndex = 0;
  let zone = 'buttons';
  let alive = true;
  let shown = false;
  let plays = 0; // player runs seen at the last onShow
  let visible = false;

  const grid = new Grid({
    cols: 4, kind: 'episode', top: GRID_TOP, height: H - GRID_TOP + SLIDE,
    getItem: i => episodes[i],
    // Settings → Home → Episode action: play, or open the episode's page.
    onSelect: selectEpisode,
  });
  body.appendChild(grid.el);

  function next() {
    const eps = have();
    return eps.find(e => e.viewOffset) || eps.find(e => !e.viewCount) || eps[0] || null;
  }

  // Settings → Hide watched → Everywhere: the episodes without the watched ones.
  const shownEps = () => (hidesWatched() ? have().filter(e => !isWatched(e)) : have());

  function countText() {
    const n = have().length;
    if (season.missing) return gaps.length + (gaps.length === 1 ? ' Episode' : ' Episodes') + '  ·  none in your library';
    const hidden = n - shownEps().length;
    return n + (n === 1 ? ' Episode' : ' Episodes') + (hidden ? '  ·  ' + hidden + ' watched hidden' : '') + (gaps.length ? '  ·  ' + gaps.length + ' missing' : '');
  }

  function renderHeader() {
    const server = srv;
    setText(title, season.parentTitle || '');
    fitText(title, 70, 42);
    setText(sub, season.title || '');
    const n = season.leafCount || have().length || gaps.length;
    setText(meta, [n + (n === 1 ? ' episode' : ' episodes'), season.year || season.parentYear].filter(Boolean).join('   ·   '));
    setText(summary, season.summary || '');
    if (!season.summary && !season.missing) server.seasonSummary(season).then(text => { if (alive) setText(summary, text); }); // the show's
    if (season.thumb) poster.src = server.image(season.thumb, 300, 450);
    art.set(server.image(season.art || season.parentArt, 1920, 1080));
    ambience.set(season.UltraBlurColors);
  }

  function renderButtons() {
    buttonsEl.innerHTML = '';
    buttons = [];
    const add = (icon, label, run) => {
      const b = h('div', 'btn', buttonsEl);
      b.innerHTML = icon;
      h('span', '', b).textContent = label;
      buttons.push({ el: b, run });
    };
    const t = next();
    if (season.missing) {
      // Not in the library: nothing to play or mark.
    } else if (t) {
      if (t.viewOffset) add(icons.play, episodeLabel(t) + '  Resume ' + clock(t.viewOffset), () => playItem(t, { offset: t.viewOffset }));
      else add(icons.play, 'Play ' + episodeLabel(t), () => playItem(t, { offset: 0 }));
    }
    if (!season.missing) {
      add(icons.play, 'Play season', () => playEpisodes(season));
      add(icons.shuffle, 'Shuffle', () => playEpisodes(season, { random: true }));
      const watched = season.leafCount && season.viewedLeafCount >= season.leafCount;
      add(watched ? icons.check : icons.uncheck, watched ? 'Watched' : 'Mark watched', toggleWatched);
    }
    // Seerr: the missing season, or this season's missing episodes.
    if (seerrEnabled() && (season.missing || gaps.length)) {
      add(icons.plusCircle, reqLabel || 'Request', () => openRequest(season, refreshRequest));
    }
    if (season.parentRatingKey) {
      add(icons.tv, 'Go to show', () => {
        // Back to the show page if that's where we came from, else open it.
        const below = router.below();
        if (below && below.name === 'detail' && below.ratingKey === season.parentRatingKey) router.back();
        else router.push(DetailScreen({ ratingKey: season.parentRatingKey, type: 'show', title: season.parentTitle, $srv: season.$srv }));
      });
    }
    buttonIndex = Math.max(0, Math.min(buttonIndex, buttons.length - 1));
    renderFocus();
  }

  function renderFocus() {
    buttons.forEach((b, i) => toggleClass(b.el, 'focus', zone === 'buttons' && i === buttonIndex));
    toggleClass(el, 'in-grid', zone === 'grid');
    toggleClass(el, 'shifted', zone === 'grid');
    setTransform(body, 'translateY(' + (zone === 'grid' ? -SLIDE : 0) + 'px)');
  }

  function showEpisodes() {
    episodes = merged(shownEps(), gaps);
    setText(count, countText());
    grid.setTotal(episodes.length);
    grid.refresh();
  }

  // The Request button's word once Seerr has it ("Waiting for approval").
  let reqLabel = '';
  function refreshRequest() {
    if (!seerrEnabled() || !(season.missing || gaps.length)) return;
    requestLabel(season).then(l => { if (alive && l !== reqLabel) { reqLabel = l; renderButtons(); } });
  }

  // Discover's aired episodes the library hasn't, after the page shows.
  async function loadGaps() {
    const found = await missingIn(season, have()).catch(() => []);
    if (!alive || (!found.length && !gaps.length)) return;
    if (found.length && !gaps.length) setTimeout(refreshRequest, 0);
    const at = zone === 'grid' ? grid.current() : null;
    gaps = found;
    showEpisodes();
    if (at) grid.focusIndex(Math.max(0, episodes.indexOf(at)));
    renderHeader();
    renderButtons();
  }

  async function load() {
    try {
      if (season.missing) {
        // A season that isn't in the library: Discover's episodes, all greyed.
        renderHeader();
        await loadGaps();
        renderButtons();
        return;
      }
      const server = srv;
      const [full, kids] = await Promise.all([server.metadata(season.ratingKey), server.children(season.ratingKey)]);
      if (!alive) return;
      season = full || season;
      if (visible) playTheme(season);
      mine = kids.filter(k => k.type === 'episode');
      showEpisodes();
      renderHeader();
      renderButtons();
      loadGaps();
      // Episodes all showing the same picture get Discover's stills.
      fixStills(have(), season).then(fixed => { if (fixed && alive) { mine = fixed; episodes = merged(shownEps(), gaps); grid.refresh(); } }, () => {});
    } catch (e) {
      error('season load failed', e);
      setText(summary, 'Couldn\'t load this season.');
    }
  }

  async function toggleWatched() {
    const server = srv;
    const watched = season.leafCount && season.viewedLeafCount >= season.leafCount;
    try {
      if (watched) await server.unscrobble(season.ratingKey);
      else await server.scrobble(season.ratingKey);
      server.invalidate();
      await load();
    } catch (e) {
      error('toggle watched failed', e);
    }
  }

  function toGrid() {
    if (!episodes.length) return;
    zone = 'grid';
    const t = next();
    grid.focusIndex(Math.max(0, episodes.indexOf(t)));
    renderFocus();
  }

  if (season.title) renderHeader();
  renderButtons();
  load();

  // Changed on the server (new artwork, edited details): loaded again.
  let stale = false;
  const unwatchTitles = onTitleChange(ids => {
    if (season.missing) return;
    const mine = [season.ratingKey, season.parentRatingKey].concat(have().map(e => e.ratingKey)).some(k => k != null && ids.has(String(k)));
    if (!mine) return;
    if (visible) { srv.invalidate(); load(); } else stale = true;
  });

  return {
    el,
    name: 'season',
    onShow() {
      visible = true;
      playTheme(season);
      ambience.restore();
      // Back from the player: resume points and watched state changed.
      if (shown && !season.missing && router.pushCount('player') !== plays) { srv.invalidate(); load(); }
      plays = router.pushCount('player');
      shown = true;
      if (stale) { stale = false; srv.invalidate(); load(); }
    },
    onKey(action) {
      if (zone === 'buttons') {
        switch (action) {
          case 'left': buttonIndex = Math.max(0, buttonIndex - 1); renderFocus(); return true;
          case 'right': buttonIndex = Math.min(buttons.length - 1, buttonIndex + 1); renderFocus(); return true;
          case 'enter': if (buttons[buttonIndex]) buttons[buttonIndex].run(); return true;
          case 'down': toGrid(); return true;
          case 'play': case 'playpause': { const t = next(); if (t) playItem(t, { offset: t.viewOffset || 0 }); return true; }
          case 'menu': if (!season.missing) itemMenu(season, { onPage: true, onChange: load }); return true;
        }
        return action !== 'back' && action !== 'up'; // ▲ at the top: the Home button
      }
      switch (action) {
        case 'left': grid.move(-1, 0); return true;
        case 'right': grid.move(1, 0); return true;
        case 'down': grid.move(0, 1); return true;
        case 'up':
          if (grid.index < grid.cols) { zone = 'buttons'; renderFocus(); return true; }
          grid.move(0, -1); return true;
        case 'enter': grid.select(); return true;
        case 'play': case 'playpause': { const ep = grid.current(); if (ep && !ep.missing) playItem(ep, { offset: ep.viewOffset || 0 }); return true; }
        case 'menu': itemMenu(grid.current(), { onChange: load }); return true;
        case 'info': if (grid.current()) router.push(DetailScreen(grid.current())); return true;
        case 'back': zone = 'buttons'; renderFocus(); return true;
      }
      return true;
    },
    onHide() { visible = false; leaveTheme(); },
    destroy() { alive = false; pageClock.stop(); unwatchTitles(); },
  };
}

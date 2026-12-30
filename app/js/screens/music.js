// An artist's or album's page, matching the old season page: square artwork, title,
// Play / Shuffle / Go to artist, and either an album grid (for an artist) or
// a track list (for an album) below. ▼ from the buttons slides the body up.
import { addClock } from '../ui/clock.js';
import { h, setText, setSummary, setTransform, toggleClass, fitText } from '../util/dom.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { Grid } from '../ui/grid.js';
import { Row } from '../ui/row.js';
import { W, H } from '../util/screen.js';
import { session, serverOf } from '../session.js';
import { clock, duration } from '../util/format.js';
import * as icons from '../ui/icons.js';
import * as router from '../router.js';
import { openItem, playItem, playMusic, itemMenu } from '../nav.js';
import { error } from '../util/log.js';
import { parseLyrics } from './musicplayer.js';

const ARTIST_LIST_TOP = 522;
const ARTIST_SLIDE = 420;
const ALBUM_LIST_TOP = 570;
const ALBUM_SLIDE = 0;
const TRACK_ROW_H = 64;

function releaseDate(item) {
  if (item.originallyAvailableAt) {
    const t = Date.parse(item.originallyAvailableAt + 'T12:00:00');
    if (t) return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return item.year ? String(item.year) : '';
}

const lyricStreamOf = t => ((t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0] && t.Media[0].Part[0].Stream) || []).find(s => s.streamType === 4 && s.key);

// How many of these songs have lyrics that open. Plex can list some for a
// song and then have nothing to give, so each is read, a few at a time.
// null: the page was left, or the server answered for none of them.
async function countLyrics(srv, tracks, isAlive) {
  const todo = tracks.map(lyricStreamOf).filter(Boolean);
  let n = 0;
  let isSure = !todo.length;
  const next = async () => {
    while (todo.length && isAlive()) {
      const s = todo.shift();
      const parsed = await srv.text(s.key).then(raw => { isSure = true; return parseLyrics(raw, s); }, e => { if (e.status) isSure = true; return null; });
      if (parsed && parsed.lines.length) n++;
    }
  };
  await Promise.all([next(), next(), next(), next()]);
  return isAlive() && isSure ? n : null;
}

// withLyrics: from countLyrics; null while that isn't known, and no tag.
function audioTags(tracks, withLyrics) {
  const tags = [];
  const first = tracks.find(t => t.Media && t.Media[0]);
  if (first) {
    const m = first.Media[0];
    const part = m.Part && m.Part[0];
    const stream = ((part && part.Stream) || []).find(s => s.streamType === 2) || {};
    const codec = String(stream.codec || m.audioCodec || m.container || '').toUpperCase();
    if (codec) tags.push(codec);
    const bits = stream.bitDepth ? stream.bitDepth + '-bit' : '';
    const rate = stream.samplingRate ? (stream.samplingRate / 1000).toFixed(stream.samplingRate % 1000 ? 1 : 0) + ' kHz' : '';
    const spec = [bits, rate].filter(Boolean).join(' / ');
    if (spec) tags.push(spec);
    if (m.bitrate) tags.push(m.bitrate + ' kbps');
  }
  if (tracks.length && withLyrics != null) {
    tags.push(withLyrics === tracks.length ? 'Lyrics' : withLyrics > 0 ? 'Partial lyrics' : 'No lyrics');
  }
  return tags;
}

export function MusicScreen(initial) {
  const isArtist = initial.type === 'artist';
  const listTop = isArtist ? ARTIST_LIST_TOP : ALBUM_LIST_TOP;
  const slide = isArtist ? ARTIST_SLIDE : ALBUM_SLIDE;
  const el = h('div', 'screen detail season music-page' + (isArtist ? ' music-artist' : ' music-album'));
  if (serverOf(initial) !== session.server) el.classList.add('shared-lib');
  const ambience = useAmbience(initial.UltraBlurColors);
  const art = new HeroArt(el, 'hero-art detail-art');
  const body = h('div', 'season-body', el);
  const pageClock = addClock(el, { page: true });
  const poster = h('img', 'season-poster music-poster', body);
  poster.alt = '';
  const head = h('div', 'season-head', body);
  const title = h('h1', 'detail-title', head);
  const sub = h('div', 'season-sub', head);
  const meta = h('div', 'detail-meta', head);
  const tagsEl = h('div', 'detail-tags', head);
  const summary = h('p', 'detail-summary season-summary', head);
  const actionsEl = h('div', 'detail-actions', head);
  const buttonsEl = h('div', 'detail-buttons', actionsEl);
  const flagsEl = !isArtist ? h('div', 'detail-flags', actionsEl) : null;
  const popHead = isArtist ? h('h2', 'season-count music-pop-head hidden', body) : null;
  if (popHead) popHead.textContent = 'Popular tracks';
  const popList = isArtist ? h('div', 'music-pop-list hidden', body) : null;
  const count = isArtist ? h('h2', 'season-count music-count', body) : null;
  const shelvesEl = isArtist ? h('div', 'music-shelves', body) : null;
  // Full summary overlay when the one on the page is clipped (same as detail.js).
  const more = h('div', 'detail-more hidden', el);
  const moreBox = h('div', 'detail-more-box', more);
  const moreTitle = h('h2', 'detail-more-title', moreBox);
  const moreText = h('div', 'detail-more-text', moreBox);
  h('div', 'detail-more-hint', moreBox).textContent = '▲▼ Scroll · OK or Back to close';

  const srv = serverOf(initial);
  let item = initial;
  let children = [];
  let buttons = [];
  let buttonIndex = 0;
  let trackIndex = 0;
  let trackScroll = 0;
  let zone = 'buttons';
  let alive = true;
  let grid = null;
  let trackViewport = null;
  let trackList = null;
  let trackRows = [];
  let popularAll = [];
  let popularTop = [];
  let popRows = [];
  let popIndex = 0;
  let shelves = []; // [{ row, top }]: Similar artists, Sonically similar artists

  if (isArtist) {
    const cols = 6;
    const gapX = 32;
    const w = Math.floor((W - 204 - gapX * (cols - 1)) / cols);
    grid = new Grid({
      cols, kind: 'grid', size: { w, h: w }, gapX, gapY: 32, captionH: 70,
      top: listTop, height: 4000, noScroll: true,
      getItem: i => children[i],
      onFocus: () => { if (zone === 'list') updateShift(); },
      onSelect: album => openItem(album),
    });
    body.appendChild(grid.el);
  } else {
    trackViewport = h('div', 'track-viewport', body);
    trackList = h('div', 'track-list', trackViewport);
  }

  let withLyrics = null; // songs on the album whose lyrics open
  function renderHeader() {
    setText(title, item.title || '');
    fitText(title, 70, 42);
    setText(sub, isArtist ? '' : (item.parentTitle || ''));
    const n = children.length || (isArtist ? item.childCount : item.leafCount) || 0;
    const unit = isArtist ? (n === 1 ? 'album' : 'albums') : (n === 1 ? 'track' : 'tracks');
    if (isArtist) {
      setText(meta, [n ? n + ' ' + unit : '', item.year].filter(Boolean).join('\u00a0\u00a0\u00a0'));
      const genres = (item.Genre || []).slice(0, 3).map(g => g.tag);
      setText(tagsEl, genres.join('\u00a0\u00a0\u00a0'));
      setText(count, n ? n + ' ' + (n === 1 ? 'Album' : 'Albums') : '');
    } else {
      const totalMs = children.reduce((sum, t) => sum + (t.duration || 0), 0);
      const discs = new Set(children.map(t => t.parentIndex).filter(Boolean)).size;
      const plays = children.reduce((sum, t) => sum + (t.viewCount || 0), 0) || item.viewCount || 0;
      const rating = item.userRating ? '★ ' + (item.userRating / 2).toFixed(1)
        : item.rating ? '★ ' + Number(item.rating).toFixed(1) : '';
      setText(meta, [
        n ? n + ' ' + unit : '',
        discs > 1 ? discs + ' discs' : '',
        totalMs ? duration(totalMs) : '',
        releaseDate(item),
        rating,
      ].filter(Boolean).join('\u00a0\u00a0\u00a0'));

      flagsEl.innerHTML = '';
      audioTags(children, withLyrics).forEach(t => { h('span', 'flag', flagsEl).textContent = t; });

      const genres = (item.Genre || []).slice(0, 3).map(g => g.tag);
      const tagItems = genres.concat([
        item.studio || '',
        plays ? plays + (plays === 1 ? ' play' : ' plays') : '',
      ].filter(Boolean));
      setText(tagsEl, tagItems.join('\u00a0\u00a0\u00a0'));
    }
    setSummary(summary, item.summary || '');
    const thumb = item.thumb || item.parentThumb;
    if (thumb) poster.src = srv.image(thumb, 320, 320);
    art.set(srv.image(item.art || item.parentArt || thumb, 1920, 1080));
    ambience.set(item.UltraBlurColors);
  }

  function openMore() {
    setText(moreTitle, item.title || '');
    setText(moreText, item.summary || '');
    moreText.scrollTop = 0;
    more.classList.remove('hidden');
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
    add(icons.play, 'Play', () => playMusic(item));
    if (isArtist) add(icons.radio, 'Play artist radio', playArtistRadio);
    add(icons.shuffle, 'Shuffle', () => playMusic(item, { random: true }));
    if (item.summary && (summary.scrollHeight > summary.clientHeight + 2 || item.summary.length > 180)) {
      add(icons.info, isArtist ? 'About' : 'Summary', openMore);
    }
    if (!isArtist && item.parentRatingKey) {
      add(icons.music, 'Go to artist', () => {
        const below = router.below();
        if (below && below.name === 'music' && below.ratingKey === item.parentRatingKey) router.back();
        else router.push(MusicScreen({ ratingKey: item.parentRatingKey, type: 'artist', title: item.parentTitle, $srv: item.$srv }));
      });
    }
    add(icons.dots, '', () => itemMenu(item, { onPage: true, onChange: load }));
    buttons[buttons.length - 1].el.classList.add('btn-icon');
    buttonIndex = Math.max(0, Math.min(buttonIndex, buttons.length - 1));
    measureButtons();
    renderFocus();
  }

  let btnAnimTimer = 0;
  function animateButtons() {
    clearTimeout(btnAnimTimer);
    buttonsEl.classList.add('animating');
    btnAnimTimer = setTimeout(() => { buttonsEl.classList.remove('animating'); }, 180);
  }
  function measureButtons() {
    buttons.forEach(b => {
      const sp = b.el.querySelector('span');
      if (sp && sp.scrollWidth) sp.style.setProperty('--w', sp.scrollWidth + 'px');
    });
  }

  async function playArtistRadio() {
    try {
      const RADIO_QUEUE_SIZE = 20;
      const seen = new Set();
      const pool = [];
      let pqId = null;
      let lastPqItemId = null;

      const absorb = batch => {
        if (batch.playQueueID) pqId = batch.playQueueID;
        if (batch.length && batch[batch.length - 1].playQueueItemID) {
          lastPqItemId = batch[batch.length - 1].playQueueItemID;
        }
        batch.forEach(t => {
          if (item.$srv) t.$srv = item.$srv;
          if (!seen.has(t.ratingKey)) {
            seen.add(t.ratingKey);
            pool.push(t);
          }
        });
      };

      const fetchMore = async () => {
        let batch = pqId ? await srv.artistRadio(item.ratingKey, pqId, lastPqItemId).catch(() => []) : [];
        const before = pool.length;
        absorb(batch);
        if (pool.length === before) {
          batch = await srv.artistRadio(item.ratingKey);
          absorb(batch);
          if (pool.length === before && batch.length) {
            seen.clear();
            absorb(batch);
          }
        }
      };

      absorb(await srv.artistRadio(item.ratingKey));
      for (let tries = 0; pool.length < RADIO_QUEUE_SIZE && tries < 3; tries++) {
        const before = pool.length;
        await fetchMore();
        if (pool.length === before) break;
      }

      if (pool.length) {
        const initial = pool.splice(0, RADIO_QUEUE_SIZE);
        const radioRefill = async () => {
          if (!pool.length) await fetchMore();
          return pool.shift() || null;
        };
        playItem(initial[0], { queue: initial.slice(1), radioRefill });
        return;
      }
    } catch (e) {
      error('artist radio failed', e);
    }
    playMusic(item, { random: true });
  }

  function renderTracks() {
    if (!trackList) return;
    trackList.innerHTML = '';
    // Popular tracks on this album: Plex stores Last.fm popularity in ratingCount.
    const popularKeys = new Set();
    const ranked = children.filter(t => t.ratingCount > 0).sort((a, b) => b.ratingCount - a.ratingCount);
    if (ranked.length) {
      const cap = Math.min(3, Math.max(1, Math.ceil(children.length / 4)));
      const floor = ranked[0].ratingCount * 0.45;
      ranked.slice(0, cap).forEach(t => { if (t.ratingCount >= floor) popularKeys.add(t.ratingKey); });
    }
    trackRows = children.map((t, i) => {
      const row = h('div', 'track-row', trackList);
      h('span', 'track-num', row).textContent = t.index != null ? String(t.index) : String(i + 1);
      const pop = h('span', 'track-pop', row);
      if (popularKeys.has(t.ratingKey)) pop.innerHTML = icons.fire;
      const main = h('div', 'track-main', row);
      h('div', 'track-title', main).textContent = t.title || '';
      const artist = t.originalTitle || t.grandparentTitle || '';
      if (artist && artist !== item.parentTitle) {
        h('div', 'track-artist', main).textContent = artist;
      }
      const played = h('span', 'track-played', row);
      if (t.viewCount > 0) played.innerHTML = icons.check;
      h('span', 'track-dur', row).textContent = t.duration ? clock(t.duration) : '';
      return row;
    });
    trackIndex = Math.max(0, Math.min(trackIndex, Math.max(0, children.length - 1)));
    renderTrackFocus();
  }

  function renderTrackFocus() {
    if (!trackRows.length) return;
    const viewH = trackViewport.clientHeight || (H - listTop);
    const margin = TRACK_ROW_H * 2;
    const y = trackIndex * TRACK_ROW_H;
    if (y - margin < trackScroll) trackScroll = y - margin;
    else if (y + TRACK_ROW_H + margin > trackScroll + viewH) trackScroll = y + TRACK_ROW_H + margin - viewH;
    const maxScroll = Math.max(0, trackRows.length * TRACK_ROW_H - viewH + 24);
    trackScroll = Math.max(0, Math.min(maxScroll, trackScroll));
    toggleClass(trackViewport, 'fade-top', trackScroll > 2);
    toggleClass(trackViewport, 'fade-bottom', maxScroll > 2 && trackScroll < maxScroll - 2);
    setTransform(trackList, 'translateY(' + (-trackScroll) + 'px)');
    trackRows.forEach((r, i) => toggleClass(r, 'focus', zone === 'list' && i === trackIndex));
  }

  function renderPopular() {
    if (!popList) return;
    const has = popularTop.length > 0;
    toggleClass(popHead, 'hidden', !has);
    toggleClass(popList, 'hidden', !has);
    toggleClass(el, 'has-popular', has);
    if (grid) grid.el.style.top = (has ? 888 : 482) + 'px';
    popList.innerHTML = '';
    popRows = popularTop.map((t, i) => {
      const row = h('div', 'track-row pop-row', popList);
      h('span', 'track-num', row).textContent = String(i + 1);
      const main = h('div', 'track-main', row);
      h('div', 'track-title', main).textContent = t.title || '';
      if (t.parentTitle) h('div', 'track-artist', main).textContent = t.parentTitle;
      const played = h('span', 'track-played', row);
      if (t.viewCount > 0) played.innerHTML = icons.check;
      h('span', 'track-dur', row).textContent = t.duration ? clock(t.duration) : '';
      return row;
    });
    popIndex = Math.max(0, Math.min(popIndex, Math.max(0, popularTop.length - 1)));
  }

  function renderShelves(hubList) {
    if (!shelvesEl) return;
    shelvesEl.innerHTML = '';
    shelves = [];
    const gridElTop = popularTop.length ? 888 : 482;
    const postersTop = gridElTop + 52;
    const cols = 6;
    const w = Math.floor((W - 204 - 32 * (cols - 1)) / cols);
    const rows = Math.ceil(children.length / cols);
    const totalRowsH = rows ? rows * (w + 70 + 32) - 32 : 0;
    if (grid) grid.el.style.height = (totalRowsH + 80) + 'px';
    const baseTop = postersTop + totalRowsH + 46;
    shelvesEl.style.top = baseTop + 'px';
    let y = 0;
    hubList.forEach(({ title: heading, items: list }) => {
      if (!list || !list.length) return;
      list.forEach(a => { if (item.$srv) a.$srv = item.$srv; });
      const row = new Row({
        title: heading, kind: 'poster', caption: true, items: list,
        onSelect: artist => openItem(artist),
      });
      row.el.style.top = y + 'px';
      shelvesEl.appendChild(row.el);
      shelves.push({ row, top: baseTop + y });
      y += row.height;
    });
  }

  function updateShift() {
    let shift = 0;
    if (zone.startsWith('shelf')) {
      const si = Number(zone.slice(5));
      if (shelves[si]) shift = Math.max(0, shelves[si].top - 220);
    } else if (isArtist && zone === 'popular') {
      shift = 240;
    } else if (isArtist && zone === 'list') {
      const gridElTop = popularTop.length ? 888 : 482;
      const postersTop = gridElTop + 52;
      const row = Math.floor(grid.index / grid.cols);
      shift = row === 0 ? Math.max(0, gridElTop - 60) : Math.max(0, postersTop + row * grid.stepY - 120);
    } else if (zone === 'list' && (!grid || Math.floor(grid.index / grid.cols) > 0)) {
      shift = slide;
    }
    toggleClass(el, 'shifted', shift > 0);
    setTransform(body, 'translateY(' + (-shift) + 'px)');
  }

  function renderFocus() {
    buttons.forEach((b, i) => toggleClass(b.el, 'focus', zone === 'buttons' && i === buttonIndex));
    popRows.forEach((r, i) => toggleClass(r, 'focus', zone === 'popular' && i === popIndex));
    shelves.forEach((s, i) => s.row.setActive(zone === 'shelf' + i));
    toggleClass(el, 'in-grid', zone === 'list');
    if (grid) grid.setActive(zone === 'list');
    updateShift();
    if (!isArtist) renderTrackFocus();
  }

  async function load() {
    renderHeader();
    renderButtons();
    try {
      const [full, kids] = await Promise.all([
        srv.metadata(item.ratingKey).catch(e => { error('music metadata failed', e); return null; }),
        srv.children(item.ratingKey).catch(e => { error('music children failed', e); return []; }),
      ]);
      if (!alive) return;
      if (full) item = full;
      children = kids.filter(k => (isArtist ? k.type === 'album' : k.type === 'track'));
      if (!isArtist && children.length) {
        // /children omits Part.Stream (needed for lyrics & audio spec tags), so
        // fetch full metadata for all tracks on the album in one batch call.
        const keys = children.map(t => t.ratingKey).filter(Boolean);
        if (keys.length) {
          const mc = await srv.get('/library/metadata/' + keys.join(',')).catch(() => null);
          if (!alive) return;
          if (mc && Array.isArray(mc.Metadata) && mc.Metadata.length) {
            const byKey = new Map(mc.Metadata.map(m => [String(m.ratingKey), m]));
            children = children.map(t => {
              const m = byKey.get(String(t.ratingKey));
              if (!m) return t;
              if (item.$srv) m.$srv = item.$srv;
              return m;
            });
          }
        }
      }
      if (isArtist && item.librarySectionID) {
        // /children omits Singles & EPs on Plex; query all type=9 releases for
        // this artist and merge so full albums, singles, and EPs all appear.
        // Also fetch the artist's popular tracks (sorted by ratingCount).
        const [res, popRes, relRes, simRes, sonicRes] = await Promise.all([
          srv.items(item.librarySectionID, 0, 500, {
            type: 9,
            sort: 'originallyAvailableAt:desc,year:desc',
            query: { 'artist.id': item.ratingKey },
          }).catch(() => ({ items: [] })),
          srv.items(item.librarySectionID, 0, 50, {
            type: 10,
            sort: 'ratingCount:desc',
            query: { 'artist.id': item.ratingKey },
          }).catch(() => ({ items: [] })),
          srv.get('/library/metadata/' + item.ratingKey, { includeRelated: 1, includeRelatedCount: 15 }).catch(() => null),
          srv.get('/library/metadata/' + item.ratingKey + '/similar', { limit: 20 }).catch(() => null),
          srv.get('/library/metadata/' + item.ratingKey + '/nearest', { limit: 20, maxDistance: 0.25 }).catch(() => null),
        ]);
        if (!alive) return;
        const extra = (res.items || []).filter(k => k.type === 'album');
        if (extra.length) {
          const seen = new Set(extra.map(k => k.ratingKey));
          children = extra.concat(children.filter(k => !seen.has(k.ratingKey)));
        }
        const rawPop = (popRes.items || []).filter(k => k.type === 'track' && k.ratingCount > 0);
        const albumByKey = new Map(children.map(a => [String(a.ratingKey), a]));
        const isOfficial = t => {
          const a = albumByKey.get(String(t.parentRatingKey));
          const info = ((a && a.title) || t.parentTitle || '') + ' '
            + ((a && a.Format || []).map(f => f.tag).join(' ')) + ' '
            + ((a && a.Subformat || []).map(f => f.tag).join(' '));
          return !!a && !/\b(compilation|live|single|ep|soundtrack|greatest hits|best of|anthology|collection|demo|remix)\b/i.test(info);
        };
        const byTitle = new Map();
        rawPop.forEach(t => {
          const key = (t.title || '').toLowerCase().replace(/\s*[\(\[].*?[\)\]]\s*$/g, '').trim();
          const prev = byTitle.get(key);
          if (!prev || (!isOfficial(prev) && isOfficial(t))) byTitle.set(key, t);
        });
        popularAll = Array.from(byTitle.values());
        popularAll.forEach(t => { if (item.$srv) t.$srv = item.$srv; });
        popularTop = popularAll.slice(0, 5);
        renderHeader();
        renderButtons();
        renderPopular();
        grid.setTotal(children.length);
        grid.refresh();
        const relMeta = relRes && relRes.Metadata && relRes.Metadata[0];
        const rawHubs = (relMeta && relMeta.Related && relMeta.Related.Hub) || (relRes && relRes.Hub) || [];
        const hubs = rawHubs
          .filter(hb => hb.Metadata && hb.Metadata.some(m => m.type === 'artist'))
          .map(hb => ({ title: hb.title || 'Similar artists', items: hb.Metadata.filter(m => m.type === 'artist') }));
        const hasSim = hubs.some(hb => !/sonic/i.test(hb.title));
        const hasSonic = hubs.some(hb => /sonic/i.test(hb.title));
        const simItems = (simRes && simRes.Metadata || []).filter(m => m.type === 'artist');
        const sonicItems = (sonicRes && sonicRes.Metadata || []).filter(m => m.type === 'artist');
        if (!hasSim && simItems.length) hubs.unshift({ title: 'Similar artists', items: simItems });
        if (!hasSonic && sonicItems.length) hubs.push({ title: 'Sonically similar artists', items: sonicItems });
        renderShelves(hubs);
        renderFocus();
        return;
      }
      renderHeader();
      renderButtons();
      if (isArtist) {
        renderPopular();
        grid.setTotal(children.length);
        grid.refresh();
      } else {
        renderTracks();
        countLyrics(srv, children, () => alive).then(n => { if (n != null) { withLyrics = n; renderHeader(); } });
      }
    } catch (e) {
      error('music page failed', e);
    }
  }
  load();

  return {
    el,
    name: 'music',
    ratingKey: initial.ratingKey,
    onShow() {
      ambience.restore();
      renderHeader();
      if (item.summary) renderButtons();
      if (grid) grid.refresh();
    },
    onKey(action) {
      if (!more.classList.contains('hidden')) {
        if (action === 'up' || action === 'down') moreText.scrollTop += action === 'down' ? 156 : -156;
        if (action === 'back' || action === 'enter') more.classList.add('hidden');
        return true;
      }
      if (zone === 'buttons') {
        switch (action) {
          case 'left':
            if (buttonIndex === 0) return false;
            buttonIndex--; animateButtons(); renderFocus(); return true;
          case 'right': {
            const next = Math.min(buttons.length - 1, buttonIndex + 1);
            if (next !== buttonIndex) { buttonIndex = next; animateButtons(); renderFocus(); }
            return true;
          }
          case 'enter': if (buttons[buttonIndex]) buttons[buttonIndex].run(); return true;
          case 'down':
            if (isArtist && popularTop.length) { zone = 'popular'; popIndex = 0; renderFocus(); }
            else if (children.length) { zone = 'list'; renderFocus(); }
            return true;
          case 'up': return false;
          case 'play': case 'playpause': playMusic(item); return true;
        }
        return false;
      }
      if (zone === 'popular') {
        const cur = popularAll[popIndex];
        switch (action) {
          case 'left': return false;
          case 'up':
            if (popIndex > 0) { popIndex--; renderFocus(); }
            else { zone = 'buttons'; renderFocus(); }
            return true;
          case 'down':
            if (popIndex < popularTop.length - 1) { popIndex++; renderFocus(); }
            else if (children.length) { zone = 'list'; renderFocus(); }
            return true;
          case 'enter': case 'play': case 'playpause':
            if (cur) playItem(cur, { queue: popularAll.slice(popIndex + 1), history: popularAll.slice(0, popIndex) });
            return true;
          case 'menu': if (cur) itemMenu(cur, { onChange: load }); return true;
          case 'back': return false;
        }
        return true;
      }
      if (zone.startsWith('shelf')) {
        const si = Number(zone.slice(5));
        const row = shelves[si] && shelves[si].row;
        const cur = row && row.current();
        switch (action) {
          case 'left':
            if (!row || row.index === 0) return false;
            row.move(-1); return true;
          case 'right': if (row) row.move(1); return true;
          case 'up':
            if (si > 0) zone = 'shelf' + (si - 1);
            else if (children.length) zone = 'list';
            else if (popularTop.length) { zone = 'popular'; popIndex = popularTop.length - 1; }
            else zone = 'buttons';
            renderFocus();
            return true;
          case 'down':
            if (si < shelves.length - 1) { zone = 'shelf' + (si + 1); renderFocus(); }
            return true;
          case 'enter': if (row) row.select(); return true;
          case 'play': case 'playpause': if (cur) playMusic(cur); return true;
          case 'back': return false;
        }
        return true;
      }
      if (isArtist) {
        const cur = grid.current();
        switch (action) {
          case 'left': return grid.move(-1, 0);
          case 'right': grid.move(1, 0); return true;
          case 'up':
            if (grid.index < grid.cols) {
              if (popularTop.length) { zone = 'popular'; popIndex = popularTop.length - 1; }
              else zone = 'buttons';
              renderFocus();
              return true;
            }
            grid.move(0, -1); return true;
          case 'down':
            if (!grid.move(0, 1) && shelves.length) { zone = 'shelf0'; renderFocus(); }
            return true;
          case 'enter': grid.select(); return true;
          case 'play': case 'playpause': if (cur) playMusic(cur); return true;
          case 'menu': if (cur) itemMenu(cur, { onChange: () => { if (grid) grid.refresh(); } }); return true;
          case 'back': return false;
        }
        return false;
      }
      const cur = children[trackIndex];
      switch (action) {
        case 'up':
          if (trackIndex === 0) { zone = 'buttons'; renderFocus(); return true; }
          trackIndex--; renderTrackFocus(); return true;
        case 'down':
          if (trackIndex < children.length - 1) { trackIndex++; renderTrackFocus(); }
          return true;
        case 'enter': case 'play': case 'playpause':
          if (cur) playItem(cur, { queue: children.slice(trackIndex + 1), history: children.slice(0, trackIndex) });
          return true;
        case 'menu': if (cur) itemMenu(cur); return true;
        case 'back': return false;
      }
      return false;
    },
    destroy() {
      alive = false;
      pageClock.stop();
    },
  };
}

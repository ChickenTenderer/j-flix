// An artist's or album's page, matching the old season page: square artwork, title,
// Play / Shuffle / Go to artist, and either an album grid (for an artist) or
// a track list (for an album) below. ▼ from the buttons slides the body up.
import { addClock } from '../ui/clock.js';
import { h, setText, setTransform, toggleClass, fitText } from '../util/dom.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { Grid } from '../ui/grid.js';
import { W, H } from '../util/screen.js';
import { session, serverOf } from '../session.js';
import { clock, duration } from '../util/format.js';
import * as icons from '../ui/icons.js';
import * as router from '../router.js';
import { openItem, playItem, playMusic, itemMenu } from '../nav.js';
import { error } from '../util/log.js';

const ARTIST_LIST_TOP = 530;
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

function audioQuality(tracks) {
  const first = tracks.find(t => t.Media && t.Media[0]);
  if (!first) return '';
  const m = first.Media[0];
  const part = m.Part && m.Part[0];
  const stream = ((part && part.Stream) || []).find(s => s.streamType === 2) || {};
  const codec = String(stream.codec || m.audioCodec || m.container || '').toUpperCase();
  const bits = stream.bitDepth ? stream.bitDepth + '-bit' : '';
  const rate = stream.samplingRate ? (stream.samplingRate / 1000).toFixed(stream.samplingRate % 1000 ? 1 : 0) + ' kHz' : '';
  const spec = [bits, rate].filter(Boolean).join(' / ');
  const br = m.bitrate ? m.bitrate + ' kbps' : '';
  return [codec, spec, br].filter(Boolean).join(' · ');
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
  const stats = !isArtist ? h('div', 'music-stats', head) : null;
  const summary = h('p', 'detail-summary season-summary', head);
  const buttonsEl = h('div', 'detail-buttons', head);
  const count = isArtist ? h('h2', 'season-count music-count', body) : null;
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

  if (isArtist) {
    const cols = 6;
    const gapX = 32;
    const w = Math.floor((W - 192 - gapX * (cols - 1)) / cols);
    grid = new Grid({
      cols, kind: 'grid', size: { w, h: w }, gapX, gapY: 32, captionH: 70,
      top: listTop, height: H - listTop + slide,
      getItem: i => children[i],
      onFocus: () => { if (zone === 'list') updateShift(); },
      onSelect: album => openItem(album),
    });
    body.appendChild(grid.el);
  } else {
    trackViewport = h('div', 'track-viewport', body);
    trackList = h('div', 'track-list', trackViewport);
  }

  function renderHeader() {
    setText(title, item.title || '');
    fitText(title, 70, 42);
    setText(sub, isArtist ? '' : (item.parentTitle || ''));
    const n = children.length || (isArtist ? item.childCount : item.leafCount) || 0;
    const unit = isArtist ? (n === 1 ? 'album' : 'albums') : (n === 1 ? 'track' : 'tracks');
    if (isArtist) {
      setText(meta, [n ? n + ' ' + unit : '', item.year].filter(Boolean).join('   ·   '));
      setText(count, n ? n + ' ' + (n === 1 ? 'Album' : 'Albums') : '');
    } else {
      const totalMs = children.reduce((sum, t) => sum + (t.duration || 0), 0);
      const discs = new Set(children.map(t => t.parentIndex).filter(Boolean)).size;
      const genres = (item.Genre || []).slice(0, 3).map(g => g.tag).join(', ');
      setText(meta, [
        n ? n + ' ' + unit : '',
        discs > 1 ? discs + ' discs' : '',
        totalMs ? duration(totalMs) : '',
        releaseDate(item),
        genres,
      ].filter(Boolean).join('   ·   '));

      const plays = children.reduce((sum, t) => sum + (t.viewCount || 0), 0) || item.viewCount || 0;
      const rating = item.userRating ? '★ ' + (item.userRating / 2).toFixed(1)
        : item.rating ? '★ ' + Number(item.rating).toFixed(1) : '';
      const tags = (item.Style || []).concat(item.Mood || []).slice(0, 3).map(t => t.tag).join(', ');
      setText(stats, [
        audioQuality(children),
        item.studio || '',
        plays ? plays + (plays === 1 ? ' play' : ' plays') : '',
        rating,
        tags,
      ].filter(Boolean).join('   ·   '));
    }
    setText(summary, item.summary || '');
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
    renderFocus();
  }

  function renderTracks() {
    if (!trackList) return;
    trackList.innerHTML = '';
    trackRows = children.map((t, i) => {
      const row = h('div', 'track-row', trackList);
      h('span', 'track-num', row).textContent = t.index != null ? String(t.index) : String(i + 1);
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

  function updateShift() {
    const shifted = zone === 'list' && (!grid || Math.floor(grid.index / grid.cols) > 0);
    toggleClass(el, 'shifted', shifted);
    setTransform(body, 'translateY(' + (shifted ? -slide : 0) + 'px)');
  }

  function renderFocus() {
    buttons.forEach((b, i) => toggleClass(b.el, 'focus', zone === 'buttons' && i === buttonIndex));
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
      if (isArtist && item.librarySectionID) {
        // /children omits Singles & EPs on Plex; query all type=9 releases for
        // this artist and merge so full albums, singles, and EPs all appear.
        const res = await srv.items(item.librarySectionID, 0, 500, {
          type: 9,
          sort: 'originallyAvailableAt:desc,year:desc',
          query: { 'artist.id': item.ratingKey },
        }).catch(() => ({ items: [] }));
        if (!alive) return;
        const extra = (res.items || []).filter(k => k.type === 'album');
        if (extra.length) {
          const seen = new Set(extra.map(k => k.ratingKey));
          children = extra.concat(children.filter(k => !seen.has(k.ratingKey)));
        }
      }
      renderHeader();
      renderButtons();
      if (isArtist) {
        grid.setTotal(children.length);
        grid.refresh();
      } else {
        renderTracks();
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
          case 'left': buttonIndex = Math.max(0, buttonIndex - 1); renderFocus(); return true;
          case 'right': buttonIndex = Math.min(buttons.length - 1, buttonIndex + 1); renderFocus(); return true;
          case 'enter': if (buttons[buttonIndex]) buttons[buttonIndex].run(); return true;
          case 'down':
            if (children.length) { zone = 'list'; renderFocus(); }
            return true;
          case 'up': return false;
          case 'play': case 'playpause': playMusic(item); return true;
        }
        return false;
      }
      if (isArtist) {
        const cur = grid.current();
        switch (action) {
          case 'left': grid.move(-1, 0); return true;
          case 'right': grid.move(1, 0); return true;
          case 'up':
            if (grid.index < grid.cols) { zone = 'buttons'; renderFocus(); return true; }
            grid.move(0, -1); return true;
          case 'down': grid.move(0, 1); return true;
          case 'enter': grid.select(); return true;
          case 'play': case 'playpause': if (cur) playMusic(cur); return true;
          case 'menu': if (cur) itemMenu(cur, { onChange: () => { if (grid) grid.refresh(); } }); return true;
          case 'back': zone = 'buttons'; renderFocus(); return true;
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
        case 'back': zone = 'buttons'; renderFocus(); return true;
      }
      return false;
    },
    destroy() {
      alive = false;
      pageClock.stop();
    },
  };
}

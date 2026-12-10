// Live mini-previews for visual settings, shown in the left pane of Settings.
import { h, setText } from '../util/dom.js';
import { pref, originalTitleMode } from '../util/prefs.js';
import { hudEnabled } from './hud.js';
import * as store from '../util/store.js';
import { timeOfDay, clockMode, duration } from '../util/format.js';
import { session } from '../session.js';
import { request } from '../plex/client.js';
import { load } from './images.js';
import { error } from '../util/log.js';
import * as icons from './icons.js';
import { ratingConfig } from './ratings.js';
import { startPipes } from './pipes.js';
import { startStarfield } from './starfield.js';
import { startBeziers } from './beziers.js';
import { startAurora, startNebula, startPlasma, startFireflies, startLava, startWaves, startPool } from './scenes.js';
import { startBlackHole } from './blackhole.js';

const SAVER_SCENES = {
  aurora: startAurora, nebula: startNebula, plasma: startPlasma, fireflies: startFireflies,
  lava: startLava, waves: startWaves, pool: startPool, blackhole: startBlackHole,
};

// Sample artwork fetched once per app run: a few posters (for single-poster
// and 3-tile row previews, plus a long-titled item for Scroll long titles)
// and one TV episode (with its show poster, season poster and episode still).
let sampleOnce = null;
function previewMedia() {
  if (!sampleOnce) {
    sampleOnce = (async () => {
      const server = session.server;
      const out = { posters: [], items: [], photos: [], longItem: null, ep: null, cast: null, friends: [] };
      if (!server) return out;
      const libs = await server.sections();
      const mediaLib = libs.find(l => l.type === 'movie' || l.type === 'show') || libs[0];
      const showLibs = libs.filter(l => l.type === 'show');
      const photoLibs = server.photoSections ? await server.photoSections().catch(() => []) : [];
      const photoLib = photoLibs[0];

      const tasks = [];
      if (mediaLib) {
        tasks.push((async () => {
          const mc = await server.get('/library/sections/' + mediaLib.key + '/all', {
            type: mediaLib.type === 'show' ? 2 : 1, sort: 'random',
            'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 18,
          });
          const list = (mc.Metadata || []).filter(m => m.thumb);
          out.items = list.map(m => ({
            url: server.image(m.thumb, 360, 540),
            art: m.art ? server.image(m.art, 640, 360) : '',
            title: m.title || '',
            sub: [m.year, m.duration ? duration(m.duration) : ''].filter(Boolean).join('  ·  '),
          }));
          out.posters = out.items.slice(0, 3).map(m => m.url);
          // Pick the item with the longest title so Scroll long titles pairs
          // a real long title with its own poster.
          const longest = list.reduce((best, m) => (!best || (m.title || '').length > (best.title || '').length ? m : best), null);
          if (longest) {
            out.longItem = {
              poster: server.image(longest.thumb, 360, 540),
              title: longest.title || '',
            };
          }
          // Find a real cast member with a photo for Cast photos preview.
          for (const item of list.slice(0, 4)) {
            const full = await server.get('/library/metadata/' + item.ratingKey);
            const meta = (full.Metadata || [])[0];
            const role = meta && (meta.Role || []).find(r => r.thumb);
            if (role) {
              out.cast = { photo: server.image(role.thumb, 300, 300), name: role.tag || '' };
              break;
            }
          }
        })().catch(e => error('settings preview posters failed', e)));
      }

      if (session.token) {
        tasks.push(
          request('https://community.plex.tv/api', {
            method: 'POST', token: session.token, timeout: 10000,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: '{ activityFeed(first: 20) { nodes { userV2 { username displayName avatar } } } }' }),
          }).then(json => {
            const seen = {};
            const nodes = (json && json.data && json.data.activityFeed && json.data.activityFeed.nodes) || [];
            for (const n of nodes) {
              const u = n && n.userV2;
              const name = u && (u.displayName || u.username);
              if (name && !seen[name]) {
                seen[name] = 1;
                out.friends.push({ name, avatar: u.avatar || '' });
                if (out.friends.length >= 3) break;
              }
            }
          }).catch(e => error('settings preview friends failed', e))
        );
      }

      if (photoLib) {
        tasks.push((async () => {
          const isPhoto = m => m && m.type === 'photo' && Array.isArray(m.Media) && m.Media.length > 0 && !m.Media[0].videoCodec && !m.duration;
          const isFolder = m => m && m.key && (!m.Media || !m.Media.length);
          const photoPath = m => m.thumb || (m.Media && m.Media[0] && m.Media[0].Part && m.Media[0].Part[0] && m.Media[0].Part[0].key) || '';
          const found = [];
          async function walk(path, depth) {
            if (found.length >= 8 || depth > 4) return;
            const mc = await server.get(path, {
              sort: 'random', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 30,
            }).catch(() => null);
            const items = (mc && (mc.Metadata || mc.Directory)) || [];
            const folders = [];
            for (const m of items) {
              if (isPhoto(m) && photoPath(m)) found.push(m);
              else if (isFolder(m)) folders.push(m);
            }
            for (const f of folders.slice(0, 4)) {
              if (found.length >= 8) break;
              await walk(f.key, depth + 1);
            }
          }
          await walk('/library/sections/' + photoLib.key + '/all', 0);
          out.photos = found.slice(0, 8).map(m => ({
            url: server.image(photoPath(m), 640, 360),
            title: m.title || '',
          }));
        })().catch(e => error('settings preview photos failed', e)));
      }

      if (showLibs.length) {
        tasks.push((async () => {
          let show = null;
          let fallback = null;
          for (const lib of showLibs) {
            const mc = await server.get('/library/sections/' + lib.key + '/all', {
              type: 2, sort: 'random',
              'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 25,
            });
            const shows = mc.Metadata || [];
            if (!fallback && shows[0]) fallback = shows[0];
            show = shows.find(s => (s.childCount || 0) >= 2 && s.thumb);
            if (show) break;
          }
          show = show || fallback;
          if (!show) return;
          const sc = await server.get('/library/metadata/' + show.ratingKey + '/children');
          const seasons = (sc.Metadata || []).filter(s => s.index > 0);
          const season = seasons.find(s => s.thumb && s.thumb !== show.thumb) || seasons[1] || seasons[0];
          if (!season) return;
          const ec = await server.get('/library/metadata/' + season.ratingKey + '/children', {
            'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 5,
          });
          const ep = (ec.Metadata || []).find(e => e.thumb) || (ec.Metadata || [])[0];
          const sNum = season.index != null ? 'S' + season.index : 'S1';
          const eNum = ep && ep.index != null ? 'E' + ep.index : 'E1';
          out.ep = {
            series: show.thumb ? server.image(show.thumb, 360, 540) : '',
            season: season.thumb ? server.image(season.thumb, 360, 540) : '',
            thumb: ep && ep.thumb ? server.image(ep.thumb, 640, 360) : '',
            code: sNum + ' · ' + eNum,
          };
        })().catch(e => error('settings preview episode failed', e)));
      }

      await Promise.all(tasks);
      return out;
    })().catch(e => { error('settings preview media failed', e); sampleOnce = null; return { posters: [], longItem: null, ep: null }; });
  }
  return sampleOnce;
}

const PREVIEW_KEYS = {
  textSize: 1, clock: 1, clockOnDetails: 1,
  rowFocus: 1, focusStyle: 1, scrollTitles: 1, focusGlow: 1,
  tileCorners: 1, badgeStyle: 1, episodeArt: 1, showEpisodeNumber: 1,
  buttonLabels: 1, ratingLogos: 1, ratingOrder: 1,
  showAdvisory: 1, reviews: 1, originalTitle: 1, hideSpoilers: 1, showMissing: 1,
  castShape: 1, showActivity: 1,
  libraryView: 1, libraryDensity: 1, gridSpacing: 1,
  hideWatched: 1, showWatched: 1, showUnwatchedCount: 1,
  homeLogo: 1, shelvesInBar: 1, smartRows: 1, airingRows: 1,
  heroCarousel: 1, previewTiles: 1,
  displayMode: 1, playbackInfo: 1, streamTags: 1,
  introSkip: 1, credits: 1, recapSkip: 1, adSkip: 1,
  osdSummary: 1, osdArt: 1, castOnPause: 1,
  screensaverLogo: 1, screensaverLayout: 1, screensaverText: 1, screensaverGradient: 1, screensaverScene: 1,
  hud: 1,
};

export function hasSettingPreview(key) {
  return !!PREVIEW_KEYS[key];
}

export function createSettingPreview(parent) {
  const el = h('div', 'settings-live', parent);
  el.style.display = 'none';
  let currentKey = '';
  let gen = 0;
  let stopLive = null;
  let media = { posters: [], items: [], photos: [], longItem: null, ep: null, cast: null, friends: [] };

  function cleanupLive() {
    if (stopLive) { try { stopLive(); } catch (e) {} stopLive = null; }
  }

  function makeTile(w, hPx, opts) {
    const o = opts || {};
    const tile = h('div', 'tile sp-tile' + (o.cls ? ' ' + o.cls : ''));
    tile.style.width = w + 'px';
    const frame = h('div', 'tile-frame', tile);
    frame.style.width = w + 'px';
    frame.style.height = hPx + 'px';
    const img = h('img', 'tile-img', frame);
    h('div', 'tile-ph', frame).textContent = o.ph || 'J-FLIX';
    if (o.url) load(img, o.url);
    if (o.badge) h('div', 'tile-badge', frame).textContent = o.badge;
    if (o.ep) h('div', 'tile-ep', frame).textContent = o.ep;
    if (o.cap) {
      const cap = h('div', 'tile-cap', tile);
      if (o.marquee) {
        const mq = h('span', 'mq', cap);
        mq.style.setProperty('--mq-d', '-320px');
        mq.style.setProperty('--mq-t', '6s');
        h('span', 'mq-a', mq).textContent = o.cap;
        h('span', 'mq-b', mq).textContent = o.cap;
      } else {
        cap.textContent = o.cap;
      }
    }
    return tile;
  }

  function render(key) {
    cleanupLive();
    el.innerHTML = '';
    const p0 = media.posters[0] || '';
    const p1 = media.posters[1] || p0;
    const p2 = media.posters[2] || p0;
    const ep = media.ep;

    if (key === 'tileCorners' || key === 'badgeStyle') {
      const wrap = h('div', 'sp-center', el);
      wrap.appendChild(makeTile(240, 360, {
        url: (ep && ep.series) || p0,
        badge: key === 'badgeStyle' ? '4' : '',
      }));
      return;
    }

    if (key === 'episodeArt' || key === 'showEpisodeNumber') {
      const mode = pref('episodeArt');
      const wide = mode === 'thumb';
      const wrap = h('div', 'sp-center', el);
      const url = ep
        ? (mode === 'thumb' ? ep.thumb : mode === 'season' ? (ep.season || ep.series) : (ep.series || ep.season))
        : p0;
      wrap.appendChild(makeTile(wide ? 520 : 240, wide ? 292 : 360, {
        url,
        ep: pref('showEpisodeNumber') ? ((ep && ep.code) || 'S1 · E3') : '',
      }));
      return;
    }

    if (key === 'focusStyle' || key === 'rowFocus') {
      const row = h('div', 'row active sp-row', el);
      const xs = [17, 227, 437];
      const urls = [p0, p1, p2];
      const activeIdx = pref('rowFocus') === 'left' ? 0 : 1;
      xs.forEach((x, i) => {
        const dist = Math.abs(i - activeIdx);
        const t = makeTile(186, 279, { cls: 'mag' + dist, url: urls[i] });
        t.style.left = x + 'px';
        t.style.top = '50px';
        row.appendChild(t);
      });
      const ring = h('div', 'ring on', row);
      ring.style.left = (xs[activeIdx] - 8) + 'px';
      ring.style.top = '42px';
      ring.style.width = '202px';
      ring.style.height = '295px';
      return;
    }

    if (key === 'focusGlow') {
      const stage = h('div', 'sp-stage', el);
      const t = makeTile(224, 336, { cls: 'mag0', url: p0 });
      t.style.left = '208px';
      t.style.top = '22px';
      stage.appendChild(t);
      const ring = h('div', 'ring on sp-ring-always', stage);
      ring.style.left = '200px';
      ring.style.top = '14px';
      ring.style.width = '240px';
      ring.style.height = '352px';
      return;
    }

    if (key === 'scrollTitles') {
      const row = h('div', 'row active sp-row', el);
      const item = media.longItem;
      let title = (item && item.title) || 'The Fellowship of the Ring — Extended Edition';
      if (title.length < 24) title += ' — Director\'s Extended Edition';
      const t = makeTile(220, 316, {
        cls: 'mag0',
        url: (item && item.poster) || p0,
        cap: title,
        marquee: pref('scrollTitles'),
      });
      t.style.left = '210px';
      t.style.top = '12px';
      row.appendChild(t);
      return;
    }

    if (key === 'textSize') {
      const card = h('div', 'sp-text-card', el);
      h('div', 'sp-text-title', card).textContent = 'Summary';
      h('div', 'sp-text-body', card).textContent =
        'A young hobbit sets out on a perilous journey across Middle-earth to destroy a powerful ring before darkness falls.';
      return;
    }

    if (key === 'clock' || key === 'clockOnDetails') {
      const card = h('div', 'sp-clock-card', el);
      const mode = clockMode();
      const show = key === 'clock' ? mode !== 'off' : mode !== 'off' && pref('clockOnDetails');
      h('div', 'sp-clock-bar', card).textContent = key === 'clockOnDetails' ? 'Title page' : 'Top bar';
      const time = h('div', 'sp-clock-time' + (show ? '' : ' off'), card);
      setText(time, show ? timeOfDay(new Date()) : 'Off');
      return;
    }

    if (key === 'buttonLabels') {
      const wrap = h('div', 'sp-center', el);
      const bar = h('div', 'detail-buttons sp-buttons', wrap);
      const btns = [
        { icon: icons.play, label: 'Play', focus: true },
        { icon: icons.film, label: 'Trailer' },
        { icon: icons.bookmark, label: 'Watchlist' },
      ];
      btns.forEach(b => {
        const btn = h('div', 'btn' + (b.focus ? ' focus' : ''), bar);
        btn.innerHTML = b.icon + '<span>' + b.label + '</span>';
      });
      return;
    }

    if (key === 'ratingLogos' || key === 'ratingOrder') {
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-title', card).textContent = 'Spirited Away';
      const row = h('div', 'ratings sp-ratings', card);
      const mono = pref('ratingLogos') === 'mono' ? ' class="mono"' : '';
      const { order, hidden } = ratingConfig();
      const samples = {
        rt: '<span class="rating rating-rtFresh"><img' + mono + ' src="img/ratings/rtFresh.png" alt="">96%</span>',
        imdb: '<span class="rating rating-imdb"><img' + mono + ' src="img/ratings/imdb.png" alt="">8.6</span>',
        tmdb: '<span class="rating rating-tmdb"><img' + mono + ' src="img/ratings/tmdb.png" alt="">85%</span>',
        oscars: '<span class="rating rating-oscar">' + icons.statuette + '×1</span>',
      };
      const html = order.filter(k => !hidden.includes(k)).map(k => samples[k]).join('');
      if (html) row.innerHTML = html;
      else h('div', 'sp-muted', card).textContent = 'All ratings hidden';
      return;
    }

    if (key === 'showAdvisory') {
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-title', card).textContent = 'Spirited Away';
      if (pref('showAdvisory')) {
        const adv = h('div', 'detail-advisory sp-advisory', card);
        h('span', 'advisory-age', adv).textContent = '9+';
        h('span', 'advisory-line', adv).textContent = 'Magnificent movie with scary creatures and a strong heroine.';
      } else {
        h('div', 'sp-muted', card).textContent = 'Age rating hidden';
      }
      return;
    }

    if (key === 'reviews') {
      const mode = pref('reviews');
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-eyebrow', card).textContent = 'Ratings & Reviews';
      if (mode === 'off') {
        h('div', 'sp-muted', card).textContent = 'Row hidden';
        return;
      }
      const grid = h('div', 'sp-reviews', card);
      if (mode === 'both' || mode === 'users') {
        const r = h('div', 'sp-review', grid);
        h('div', 'sp-review-src', r).textContent = 'Plex user · ★★★★★';
        h('div', 'sp-review-txt', r).textContent = '“A masterpiece of animation that gets better every watch.”';
      }
      if (mode === 'both' || mode === 'critics') {
        const r = h('div', 'sp-review', grid);
        h('div', 'sp-review-src', r).textContent = 'Rotten Tomatoes critic';
        h('div', 'sp-review-txt', r).textContent = '“Dazzling, heartfelt and endlessly imaginative.”';
      }
      return;
    }

    if (key === 'originalTitle') {
      const mode = originalTitleMode();
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-title', card).textContent = 'Spirited Away';
      const sub = mode === 'original' ? '千と千尋の神隠し'
        : mode === 'latin' ? 'Sen to Chihiro no Kamikakushi'
        : mode === 'both' ? '千と千尋の神隠し  ·  Sen to Chihiro no Kamikakushi'
        : '';
      if (sub) h('div', 'sp-orig-sub', card).textContent = sub;
      else h('div', 'sp-muted', card).textContent = '2001  ·  2h 5m  ·  PG';
      return;
    }

    if (key === 'hideSpoilers') {
      const hideSum = pref('hideSpoilers');
      const hidePic = pref('spoilerPictures');
      const hideTit = pref('spoilerTitles');
      const card = h('div', 'sp-spoiler-card', el);
      const pic = h('div', 'sp-spoiler-pic', card);
      const img = h('img', 'tile-img', pic);
      if (ep && ep.thumb) load(img, ep.thumb);
      if (hidePic) {
        const mask = h('div', 'sp-spoiler-mask', pic);
        mask.textContent = 'Picture hidden';
      }
      const info = h('div', 'sp-spoiler-info', card);
      h('div', 'sp-spoiler-title', info).textContent = hideTit ? 'Episode 3' : 'The Final Confrontation';
      h('div', 'sp-spoiler-sum' + (hideSum ? ' hidden' : ''), info).textContent =
        hideSum ? 'Summary hidden' : 'The secret identity of the mole is revealed just before the heist begins.';
      return;
    }

    if (key === 'showMissing') {
      const stage = h('div', 'sp-stage', el);
      const t1 = makeTile(260, 146, { url: ep && ep.thumb, ep: 'S2 · E1', cap: 'In your library' });
      t1.style.left = '44px';
      t1.style.top = '90px';
      stage.appendChild(t1);
      if (pref('showMissing')) {
        const t2 = makeTile(260, 146, { cls: 'tile-missing', url: ep && ep.thumb, ep: 'Missing', cap: 'Not in library' });
        t2.style.left = '336px';
        t2.style.top = '90px';
        stage.appendChild(t2);
      }
      return;
    }

    if (key === 'castShape') {
      const wrap = h('div', 'sp-center', el);
      const c = media.cast;
      const tile = makeTile(220, 220, {
        cls: 'tile-person',
        url: c && c.photo,
        ph: c && c.name ? c.name.split(' ').map(w => w[0]).slice(0, 2).join('') : 'HM',
        cap: (c && c.name) || 'Hayao Miyazaki',
      });
      wrap.appendChild(tile);
      return;
    }

    if (key === 'showActivity') {
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-eyebrow', card).textContent = 'Activity';
      if (pref('showActivity')) {
        const people = media.friends.length
          ? media.friends
          : (session.user ? [{ name: session.user.title || 'You', avatar: session.user.thumb || '' }] : [{ name: 'You', avatar: '' }]);
        const pill = h('div', 'btn detail-activity sp-act-btn', card);
        const faces = h('div', 'act-faces', pill);
        people.forEach(p => {
          if (p.avatar) {
            const img = h('img', 'sp-act-img', faces);
            img.src = p.avatar;
          } else {
            h('span', 'sp-act-dot', faces).textContent = (p.name || '?')[0].toUpperCase();
          }
        });
        h('span', '', pill).textContent = 'Activity by ' + people.map(p => p.name).join(', ');
      } else {
        h('div', 'sp-muted', card).textContent = 'Activity hidden';
      }
      return;
    }

    if (key === 'libraryView' || key === 'libraryDensity' || key === 'gridSpacing') {
      const view = key === 'libraryView' ? pref('libraryView') : 'grid';
      const card = h('div', 'sp-lib-card', el);
      const listItems = media.items.length ? media.items : [
        { url: p0, title: 'Spirited Away', sub: '2001  ·  2h 5m' },
        { url: p1, title: 'Blade Runner 2049', sub: '2017  ·  2h 44m' },
        { url: p2, title: 'Arrival', sub: '2016  ·  1h 56m' },
      ];
      if (view === 'list') {
        const list = h('div', 'sp-lib-list', card);
        listItems.slice(0, 3).forEach(it => {
          const row = h('div', 'sp-lib-row', list);
          const thumb = h('div', 'sp-lib-thumb', row);
          const img = h('img', 'tile-img', thumb);
          if (it.url) load(img, it.url);
          const meta = h('div', 'sp-lib-meta', row);
          h('div', 'sp-lib-name', meta).textContent = it.title;
          if (it.sub) h('div', 'sp-lib-sub', meta).textContent = it.sub;
        });
        return;
      }
      const cols = Math.max(3, Math.min(12, Number(pref('libraryDensity')) || 6));
      const gap = { tight: 8, normal: 16, spacious: 26 }[pref('gridSpacing')] || 16;
      const grid = h('div', 'sp-lib-grid', card);
      grid.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
      grid.style.gap = gap + 'px';
      for (let i = 0; i < cols * 2; i++) {
        const cell = h('div', 'tile-frame sp-lib-cell', grid);
        const img = h('img', 'tile-img', cell);
        const it = listItems[i % listItems.length];
        if (it && it.url) load(img, it.url);
      }
      return;
    }

    if (key === 'showWatched') {
      const wrap = h('div', 'sp-center', el);
      const tile = makeTile(240, 360, { url: p0 });
      if (pref('showWatched')) {
        const b = h('div', 'tile-badge done', tile.querySelector('.tile-frame'));
        b.innerHTML = icons.check;
      }
      wrap.appendChild(tile);
      return;
    }

    if (key === 'showUnwatchedCount') {
      const wrap = h('div', 'sp-center', el);
      wrap.appendChild(makeTile(240, 360, {
        url: (ep && (ep.series || ep.season)) || p0,
        badge: pref('showUnwatchedCount') ? '4' : '',
      }));
      return;
    }

    if (key === 'hideWatched') {
      const mode = pref('hideWatched');
      const stage = h('div', 'sp-stage', el);
      const xs = [17, 227, 437];
      const urls = [p0, p1, p2];
      xs.forEach((x, i) => {
        const watched = i === 1;
        if (watched && mode === 'all') return;
        const t = makeTile(186, 279, { url: urls[i], cls: watched && mode === 'home' ? 'sp-dimmed' : '' });
        if (watched) {
          const b = h('div', 'tile-badge done', t.querySelector('.tile-frame'));
          b.innerHTML = icons.check;
        }
        t.style.left = x + 'px';
        t.style.top = '50px';
        stage.appendChild(t);
      });
      return;
    }

    if (key === 'homeLogo' || key === 'shelvesInBar') {
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-eyebrow', card).textContent = 'Top bar';
      const bar = h('div', 'sp-topbar', card);
      if (pref('homeLogo')) h('span', 'sp-logo', bar).textContent = 'J-FLIX';
      ['Home', 'Movies', 'TV'].forEach((n, i) => h('span', 'sp-nav' + (i === 0 ? ' active' : ''), bar).textContent = n);
      if (pref('shelvesInBar') === 'list') {
        h('span', 'sp-nav sp-nav-pill', bar).textContent = 'Pinned ▾';
      } else {
        h('span', 'sp-nav sp-nav-pill', bar).textContent = '4K';
        h('span', 'sp-nav sp-nav-pill', bar).textContent = 'Sci-Fi';
        h('span', 'sp-nav sp-nav-pill', bar).textContent = 'More ▾';
      }
      return;
    }

    if (key === 'smartRows') {
      const wrap = h('div', 'sp-home-wrap', el);
      const hidden = pref('smartRows') ? (pref('smartRowsHidden') || []) : ['top', 'because', 'mood', 'series'];
      const first = ['top', 'because', 'mood', 'series'].find(k => !hidden.includes(k));
      if (!first) {
        const card = h('div', 'sp-card', el);
        h('div', 'sp-card-eyebrow', card).textContent = 'Additional Rows';
        h('div', 'sp-muted', card).textContent = 'Additional Rows hidden on Home';
        return;
      }
      const titles = { top: 'Top 10 this week', because: 'Because you watched', mood: 'Late-night thrills', series: 'Film series' };
      h('div', 'sp-row-head', wrap).textContent = titles[first];
      const strip = h('div', 'sp-strip', wrap);
      const listItems = media.items.length ? media.items : [{ url: p0 }, { url: p1 }, { url: p2 }];
      for (let i = 0; i < 4; i++) {
        const cell = h('div', 'tile-frame sp-strip-cell', strip);
        const img = h('img', 'tile-img', cell);
        const it = listItems[i % listItems.length];
        if (it && it.url) load(img, it.url);
        if (first === 'top') h('div', 'tile-ep', cell).textContent = '#' + (i + 1);
      }
      return;
    }

    if (key === 'airingRows') {
      const wrap = h('div', 'sp-home-wrap', el);
      if (!pref('airingRows')) {
        const card = h('div', 'sp-card', el);
        h('div', 'sp-card-eyebrow', card).textContent = 'Airing rows';
        h('div', 'sp-muted', card).textContent = 'Recently aired & Airing soon hidden';
        return;
      }
      h('div', 'sp-row-head', wrap).textContent = 'Recently aired';
      const strip = h('div', 'sp-strip', wrap);
      const t1 = h('div', 'tile-frame sp-strip-wide', strip);
      const img1 = h('img', 'tile-img', t1);
      if (ep && ep.thumb) load(img1, ep.thumb);
      h('div', 'tile-ep', t1).textContent = 'Premiere';
      const t2 = h('div', 'tile-frame sp-strip-wide tile-missing', strip);
      const img2 = h('img', 'tile-img', t2);
      if (ep && ep.thumb) load(img2, ep.thumb);
      h('div', 'tile-ep', t2).textContent = 'Missing';
      return;
    }

    if (key === 'heroCarousel') {
      const wrap = h('div', 'sp-home-wrap', el);
      const listItems = media.items.length ? media.items : [{ url: p0 }, { url: p1 }, { url: p2 }];
      if (pref('heroCarousel')) {
        const feat = listItems.find(x => x.art) || listItems[0];
        const hero = h('div', 'sp-hero-box', wrap);
        const img = h('img', 'tile-img', hero);
        if (feat && (feat.art || feat.url)) load(img, feat.art || feat.url);
        const overlay = h('div', 'sp-hero-info', hero);
        h('div', 'sp-hero-title', overlay).textContent = (feat && feat.title) || 'Featured';
        const dots = h('div', 'sp-hero-dots', overlay);
        [1, 0, 0, 0].forEach(on => h('i', on ? 'on' : '', dots));
      }
      h('div', 'sp-row-head', wrap).textContent = 'Continue Watching';
      const strip = h('div', 'sp-strip', wrap);
      for (let i = 0; i < 4; i++) {
        const cell = h('div', 'tile-frame sp-strip-cell', strip);
        const img = h('img', 'tile-img', cell);
        const it = listItems[i % listItems.length];
        if (it && it.url) load(img, it.url);
      }
      return;
    }

    if (key === 'previewTiles') {
      const wide = pref('previewTiles') !== 'poster';
      const wrap = h('div', 'sp-home-wrap', el);
      h('div', 'sp-row-head', wrap).textContent = 'TV home bar';
      const strip = h('div', 'sp-strip', wrap);
      const listItems = media.items.length ? media.items : [{ url: p0 }, { url: p1 }, { url: p2 }];
      const wideArts = listItems.map(x => x.art).filter(Boolean);
      if (ep && ep.thumb && !wideArts.includes(ep.thumb)) wideArts.push(ep.thumb);
      const count = wide ? 2 : 4;
      for (let i = 0; i < count; i++) {
        const cell = h('div', 'tile-frame ' + (wide ? 'sp-strip-wide' : 'sp-strip-cell'), strip);
        const img = h('img', 'tile-img', cell);
        const url = wide ? wideArts[i % Math.max(1, wideArts.length)] : (listItems[i % listItems.length] && listItems[i % listItems.length].url);
        if (url) load(img, url);
      }
      return;
    }

    const frameArt = (media.items.find(x => x.art) || {}).art || (ep && ep.thumb) || '';

    if (key === 'displayMode') {
      const stretch = pref('displayMode') === 'stretch';
      const box = h('div', 'sp-player', el);
      const pic = h('div', 'sp-aspect' + (stretch ? ' stretch' : ''), box);
      const img = h('img', 'tile-img', pic);
      if (frameArt) load(img, frameArt);
      return;
    }

    if (key === 'playbackInfo') {
      const stretch = pref('displayMode') === 'stretch';
      const box = h('div', 'sp-player', el);
      const pic = h('div', 'sp-aspect' + (stretch ? ' stretch' : ''), box);
      const img = h('img', 'tile-img', pic);
      if (frameArt) load(img, frameArt);
      if (store.get('playbackInfo', false)) {
        const info = h('div', 'sp-pinfo', box);
        info.textContent = 'Direct Play\nHEVC  3840×2160  ·  24 fps\nEAC3 5.1  ·  18.4 Mbps';
      }
      return;
    }

    if (key === 'streamTags') {
      const stretch = pref('displayMode') === 'stretch';
      const box = h('div', 'sp-player', el);
      const pic = h('div', 'sp-aspect' + (stretch ? ' stretch' : ''), box);
      const img = h('img', 'tile-img', pic);
      if (frameArt) load(img, frameArt);
      const osd = h('div', 'sp-osd sp-osd-top', box);
      const feat = media.items.find(x => x.art) || media.items[0];
      h('div', 'sp-osd-title', osd).textContent = (feat && feat.title) || 'Spirited Away';
      if (pref('streamTags')) {
        const tags = h('div', 'sp-osd-tags', osd);
        ['4K', 'HDR10', 'EAC3 5.1'].forEach(t => h('span', 'sp-tag', tags).textContent = t);
      }
      return;
    }

    if (key === 'introSkip' || key === 'credits' || key === 'recapSkip' || key === 'adSkip') {
      const mode = pref(key);
      const nouns = { introSkip: 'intro', credits: 'credits', recapSkip: 'recap', adSkip: 'ad' };
      const noun = nouns[key];
      const box = h('div', 'sp-player', el);
      const img = h('img', 'tile-img', box);
      if (frameArt) load(img, frameArt);
      if (mode === 'button') {
        h('div', 'sp-skip-btn', box).textContent = 'Skip ' + noun;
      } else if (mode === 'auto') {
        h('div', 'sp-skip-auto', box).textContent = 'Skips ' + noun + ' automatically';
      }
      return;
    }

    if (key === 'osdSummary' || key === 'osdArt' || key === 'castOnPause') {
      const box = h('div', 'sp-player', el);
      const img = h('img', 'tile-img', box);
      if (frameArt) load(img, frameArt);
      const osd = h('div', 'sp-osd sp-osd-top sp-osd-paused', box);
      const artMode = pref('osdArt');
      const feat = media.items.find(x => x.art) || media.items[0];
      const row = h('div', 'sp-osd-row', osd);
      if (artMode === 'poster') {
        const p = h('div', 'sp-osd-poster', row);
        const pImg = h('img', 'tile-img', p);
        if (feat && feat.url) load(pImg, feat.url);
      }
      const col = h('div', 'sp-osd-col', row);
      h('div', 'sp-osd-title' + (artMode === 'logo' ? ' logo' : ''), col).textContent = (feat && feat.title) || 'Spirited Away';
      if (pref('osdSummary') !== 'off') {
        h('div', 'sp-osd-sum', col).textContent = 'A young hero embarks on an unforgettable journey across a hidden world.';
      }
      if (pref('castOnPause')) {
        const cast = h('div', 'sp-osd-cast', col);
        const c = media.cast;
        for (let i = 0; i < 3; i++) {
          const face = h('div', 'sp-osd-face', cast);
          if (i === 0 && c && c.photo) {
            const fi = h('img', 'tile-img', face);
            load(fi, c.photo);
          } else {
            face.textContent = ['HM', 'RH', 'MI'][i];
          }
        }
      }
      return;
    }

    if (key === 'screensaverLogo' || key === 'screensaverLayout' || key === 'screensaverText' || key === 'screensaverGradient' || key === 'screensaverScene') {
      const style = pref('screensaverLogo') || 'logo';
      const layout = pref('screensaverLayout') || 'single';
      const showText = pref('screensaverText');
      const showGrad = pref('screensaverGradient');
      const box = h('div', 'sp-player sp-saver', el);
      const listItems = media.items.length ? media.items : [{ url: p0, title: 'Spirited Away' }];

      const photoItems = style === 'photos' && media.photos.length ? media.photos : listItems;

      if (style === 'posters' || style === 'photos') {
        if (layout === 'collage') {
          const grid = h('div', 'sp-saver-collage', box);
          for (let i = 0; i < 8; i++) {
            const cell = h('div', 'sp-saver-tile', grid);
            const img = h('img', 'tile-img', cell);
            const it = photoItems[i % photoItems.length];
            if (it && it.url) load(img, it.url);
          }
        } else {
          const poster = h('div', 'tile-frame ' + (style === 'photos' && media.photos.length ? 'sp-saver-photo' : 'sp-saver-single'), box);
          const pi = h('img', 'tile-img', poster);
          if (photoItems[0] && photoItems[0].url) load(pi, photoItems[0].url);
        }
      } else if (style === 'backdrops') {
        const img = h('img', 'tile-img', box);
        if (frameArt) load(img, frameArt);
      } else if (style === 'logo' || style === 'dvd') {
        const isDvd = style === 'dvd';
        const bounceX = h('div', 'sp-bounce-x' + (isDvd ? ' dvd' : ''), box);
        const bounceY = h('div', 'sp-bounce-y' + (isDvd ? ' dvd' : ''), bounceX);
        if (isDvd) {
          const dvd = h('img', 'sp-saver-dvd', bounceY);
          dvd.src = 'img/saver-dvd.png';
        } else {
          h('div', 'sp-saver-logo', bounceY).textContent = 'J-FLIX';
        }
      } else if (style === 'pipes') {
        stopLive = startPipes(box);
      } else if (style === 'starfield') {
        stopLive = startStarfield(box);
      } else if (style === 'beziers') {
        stopLive = startBeziers(box);
      } else if (style === 'scenes') {
        const sceneFn = SAVER_SCENES[pref('screensaverScene')] || startAurora;
        stopLive = sceneFn(box);
      }

      if (/^(backdrops|posters|photos)$/.test(style)) {
        if (showGrad) h('div', 'sp-saver-grad', box);
        if (showText) {
          const foot = h('div', 'sp-saver-foot', box);
          h('span', 'sp-saver-title', foot).textContent = (photoItems[0] && photoItems[0].title) || 'Spirited Away';
          h('span', 'sp-saver-clock', foot).textContent = timeOfDay(new Date());
        }
      }
      return;
    }

    if (key === 'hud') {
      const box = h('div', 'sp-player', el);
      const img = h('img', 'tile-img', box);
      if (frameArt) load(img, frameArt);
      if (hudEnabled()) {
        h('div', 'sp-hud', box).textContent = '60 fps  ·  max 16.4 ms  ·  key 8 ms';
      }
    }
  }

  return {
    update(key) {
      currentKey = key;
      el.style.display = '';
      render(key);
      if (!media.posters.length && !media.ep) {
        const g = ++gen;
        previewMedia().then(m => {
          if (g !== gen || currentKey !== key) return;
          media = m;
          if (media.posters.length || media.ep) render(key);
        });
      }
    },
    hide() {
      currentKey = '';
      gen++;
      cleanupLive();
      el.style.display = 'none';
    },
  };
}

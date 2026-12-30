// Live mini-previews for visual settings, shown in the left pane of Settings.
import { h, setText, toggleClass } from '../util/dom.js';
import { pref, originalTitleMode } from '../util/prefs.js';
import { hudEnabled } from './hud.js';
import * as store from '../util/store.js';
import { timeOfDay, clockMode, duration, clock, releaseDate } from '../util/format.js';
import { applySleeve } from './sleeve.js';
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
import { extractArtColor, artTint, normalizeLevels } from '../screens/musicplayer.js';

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
      const out = { posters: [], items: [], photos: [], longItem: null, ep: null, cast: null, friends: [], music: null };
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
            if (!out.shows) out.shows = [];
            shows.filter(s => s.thumb).forEach(s => {
              if (out.shows.length < 3) out.shows.push(server.image(s.thumb, 360, 540));
            });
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

      const musicLib = libs.find(l => l.type === 'artist');
      if (musicLib) {
        tasks.push((async () => {
          const mc = await server.get('/library/sections/' + musicLib.key + '/all', {
            type: 10, sort: 'random', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 12,
          });
          const tracks = (mc.Metadata || []).filter(t => t.thumb || t.parentThumb);
          if (!tracks.length) return;
          let picked = null;
          let lyricLines = [];
          for (const t of tracks.slice(0, 6)) {
            const full = await server.metadata(t.ratingKey).catch(() => null);
            if (!full) continue;
            if (!picked) picked = full;
            const part = full.Media && full.Media[0] && full.Media[0].Part && full.Media[0].Part[0];
            const lyr = part && (part.Stream || []).find(s => s.streamType === 4 && s.key);
            if (lyr) {
              try {
                const raw = await server.text(lyr.key);
                const lines = [];
                if (raw && raw.trim().startsWith('{')) {
                  const j = JSON.parse(raw);
                  const arr = (j.MediaContainer && j.MediaContainer.Lyrics && j.MediaContainer.Lyrics[0] && j.MediaContainer.Lyrics[0].Line) || [];
                  for (const ln of arr) {
                    const txt = (ln.Span || []).map(sp => sp.text || '').join('').trim();
                    if (txt) lines.push(txt);
                    if (lines.length >= 2) break;
                  }
                } else if (raw) {
                  for (const ln of raw.split(/\r?\n/)) {
                    const txt = ln.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
                    if (txt && !/^\[[a-z]{2,}:/i.test(txt)) lines.push(txt);
                    if (lines.length >= 2) break;
                  }
                }
                if (lines.length) { picked = full; lyricLines = lines; break; }
              } catch (e) {}
            }
          }
          if (!picked) return;
          const thumb = picked.thumb || picked.parentThumb || picked.grandparentThumb;
          const artUrl = thumb ? server.image(thumb, 300, 300) : '';
          const rawThumbUrl = thumb ? server.url(thumb) : '';
          const part = picked.Media && picked.Media[0] && picked.Media[0].Part && picked.Media[0].Part[0];
          const audioStream = part && (part.Stream || []).find(s => s.streamType === 2);
          let levels = null;
          if (audioStream && audioStream.id) {
            const lm = await server.get('/library/streams/' + audioStream.id + '/levels', { subsample: 128 }).catch(() => null);
            levels = normalizeLevels(lm && lm.Level);
          }
          let ub = picked.UltraBlurColors;
          if (!ub && picked.parentRatingKey) {
            const alb = await server.metadata(picked.parentRatingKey).catch(() => null);
            if (alb) ub = alb.UltraBlurColors;
          }
          const artRgb = (await extractArtColor(artUrl, rawThumbUrl)) || artTint(ub);
          const codec = (audioStream && audioStream.codec ? audioStream.codec.toUpperCase() : '')
            + (audioStream && audioStream.bitDepth ? ' · ' + audioStream.bitDepth + '-bit' : '');
          out.music = {
            title: picked.title || '',
            artist: picked.originalTitle || picked.grandparentTitle || '',
            album: picked.parentTitle || '',
            artUrl,
            artRgb,
            codec: codec || 'Direct Play',
            durationMs: picked.duration || 266000,
            levels,
            lyrics: lyricLines,
          };
        })().catch(() => {}));
      }

      await Promise.all(tasks);
      return out;
    })().catch(e => { error('settings preview media failed', e); sampleOnce = null; return { posters: [], longItem: null, ep: null }; });
  }
  return sampleOnce;
}

const PREVIEW_KEYS = {
  theme: 1,
  textSize: 1, clock: 1, clockOnDetails: 1,
  rowFocus: 1, focusStyle: 1, scrollTitles: 1, focusGlow: 1, scrollSpeed: 1, transparencyEffects: 1, uiSoundsMode: 1,
  tileCorners: 1, badgeStyle: 1, episodeArt: 1, showEpisodeNumber: 1,
  buttonLabels: 1, ratingLogos: 1, ratingOrder: 1, homeRatingLogos: 1, homeRatingOrder: 1,
  showAdvisory: 1, reviews: 1, originalTitle: 1, hideSpoilers: 1, showMissing: 1, singleSeasonPoster: 1,
  castShape: 1, showActivity: 1,
  libraryView: 1, libraryDensity: 1, gridSpacing: 1,
  hideWatched: 1, showWatched: 1, showUnwatchedCount: 1,
  homeLogo: 1, shelvesInBar: 1, topBarOnHome: 1, smartRows: 1, airingRows: 1,
  heroCarousel: 1, carouselAction: 1, previewTiles: 1,
  sleeves: 1, endsAt: 1, episodeDate: 1,
  displayMode: 1, playbackInfo: 1, streamTags: 1,
  introSkip: 1, credits: 1, recapSkip: 1, adSkip: 1,
  osdSummary: 1, osdArt: 1, castOnPause: 1,
  screensaverLogo: 1, screensaverLayout: 1, screensaverText: 1, screensaverGradient: 1, screensaverScene: 1,
  musicWaveform: 1, musicArtAccent: 1, musicTrackInfo: 1, musicAutoLyrics: 1, musicLrclib: 1, musicBlend: 1, musicBlendTime: 1,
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

  let themeSlide = 0;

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
        mq.style.setProperty('--mq', '-320px');
        mq.style.animationDuration = '6s';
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

    if (key === 'theme') {
      const grid = h('div', 'sp-theme-grid', el);
      const list = media.items && media.items.length ? media.items : [{ url: p0, art: p0, title: 'Featured Title' }];
      const artBg = (list[0] && (list[0].art || list[0].url)) || p0;
      const stillBg = (ep && ep.thumb) || (list[1] && list[1].art) || artBg;

      // 1. Home (full width on top)
      const sHome = h('div', 'sp-th-card sp-th-home', grid);
      const hBg = h('img', 'sp-th-bg', sHome);
      if (artBg) load(hBg, artBg);
      h('div', 'sp-th-scrim', sHome);
      const hBar = h('div', 'sp-th-bar', sHome);
      const wm = h('img', 'sp-th-logo', hBar);
      wm.src = 'img/jflix-logo.png';
      wm.alt = 'J-FLIX';
      h('span', 'sp-th-pill focus', hBar).textContent = 'Home';
      h('span', 'sp-th-nav', hBar).textContent = 'Movies';
      h('span', 'sp-th-nav', hBar).textContent = 'TV Shows';
      h('span', 'sp-th-nav', hBar).textContent = 'More ▾';
      const hHero = h('div', 'sp-th-hero', sHome);
      h('div', 'sp-th-title', hHero).textContent = (list[0] && list[0].title) || 'Featured Title';
      h('div', 'sp-th-meta', hHero).textContent = (list[0] && list[0].sub) || '2024 · PG · 1h 45m';
      h('div', 'sp-th-row-label', sHome).textContent = 'Continue Watching';
      const hRow = h('div', 'sp-th-row', sHome);
      const showPosters = media.shows && media.shows.length ? media.shows : (ep && ep.series ? [ep.series] : []);
      const epCodes = ['S1 · E6', 'S4 · E1', 'S2 · E1'];
      const progs = [65, 40, 82, 25, 55, 70];
      // 3 movie posters (no badge) + up to 3 TV show posters (with S·E badge)
      const rowTiles = [];
      for (let i = 0; i < 6; i++) {
        const showIdx = i >= 2 && i < 5 ? i - 2 : -1;
        if (showIdx >= 0 && showPosters[showIdx]) {
          rowTiles.push({ url: showPosters[showIdx], ep: epCodes[showIdx], prog: progs[i] });
        } else {
          const it = list[i % list.length];
          rowTiles.push({ url: it && it.url, ep: '', prog: progs[i] });
        }
      }
      rowTiles.forEach(t => {
        const card = h('div', 'sp-th-poster', hRow);
        const im = h('img', 'sp-th-img', card);
        if (t.url) load(im, t.url);
        if (t.ep) h('span', 'sp-th-ep', card).textContent = t.ep;
        const bar = h('div', 'sp-th-prog', card);
        h('div', 'sp-th-prog-fill', bar).style.width = t.prog + '%';
      });

      // Bottom row: Player + Explore side by side
      const pair = h('div', 'sp-th-pair', grid);

      // 2. Player with Options open
      const sPlay = h('div', 'sp-th-card sp-th-player', pair);
      const pBg = h('img', 'sp-th-bg', sPlay);
      if (stillBg) load(pBg, stillBg);
      h('div', 'sp-th-pscr', sPlay);
      const pTop = h('div', 'sp-th-ptop', sPlay);
      h('div', 'sp-th-ptitle', pTop).textContent = (list[1] && list[1].title) || (list[0] && list[0].title) || 'Now Playing';
      h('div', 'sp-th-pclock', pTop).textContent = timeOfDay(new Date());
      const pMenu = h('div', 'sp-th-menu sp-th-pmenu', sPlay);
      h('div', 'sp-th-mhead', pMenu).textContent = 'Options';
      ['Audio · 5.1', 'Subtitles · On', 'Quality · Orig'].forEach((t, i) => {
        h('div', 'sp-th-mitem' + (i === 0 ? ' focus' : ''), pMenu).textContent = t;
      });
      const pBot = h('div', 'sp-th-pbot', sPlay);
      const seek = h('div', 'sp-th-seek', pBot);
      h('div', 'sp-th-seek-fill', seek).style.width = '58%';
      const ctls = h('div', 'sp-th-ctls', pBot);
      h('span', 'sp-th-cbtn', ctls).textContent = '↺10';
      h('span', 'sp-th-cbtn focus', ctls).textContent = '▶';
      h('span', 'sp-th-cbtn', ctls).textContent = '↻30';

      // 3. Explore with item menu open
      const sExp = h('div', 'sp-th-card sp-th-explore', pair);
      const eBar = h('div', 'sp-th-bar sp-th-bar-sm', sExp);
      const eWm = h('img', 'sp-th-logo sp-th-logo-sm', eBar);
      eWm.src = 'img/jflix-logo.png';
      eWm.alt = 'J-FLIX';
      h('span', 'sp-th-nav', eBar).textContent = 'Home';
      h('span', 'sp-th-nav', eBar).textContent = 'Movies';
      h('div', 'sp-th-row-label sp-th-rl-sm', sExp).textContent = 'Recommended';
      const eRow = h('div', 'sp-th-row sp-th-erow', sExp);
      for (let i = 0; i < 4; i++) {
        const it = list[(i + 1) % list.length];
        const card = h('div', 'sp-th-poster sp-th-poster-sm' + (i === 1 ? ' focus' : ''), eRow);
        const im = h('img', 'sp-th-img', card);
        if (it && it.url) load(im, it.url);
      }
      const eMenu = h('div', 'sp-th-menu sp-th-emenu', sExp);
      h('div', 'sp-th-mhead', eMenu).textContent = (list[2] && list[2].title) || 'Nocturne';
      h('div', 'sp-th-msub', eMenu).textContent = 'not in your library';
      ['Details & request', 'Watchlist', 'Rate…'].forEach((t, i) => {
        h('div', 'sp-th-mitem' + (i === 0 ? ' focus' : ''), eMenu).textContent = t;
      });
      return;
    }

    if (key === 'musicWaveform' || key === 'musicArtAccent' || key === 'musicTrackInfo' || key === 'musicAutoLyrics' || key === 'musicLrclib' || key === 'musicBlend' || key === 'musicBlendTime') {
      const waveOn = !!pref('musicWaveform');
      const rawMode = pref('musicArtAccent');
      const mode = rawMode === true ? 'all' : rawMode === false ? 'off' : (rawMode || 'all');
      const tintText = mode === 'all' || mode === 'text';
      const tintWave = mode === 'all' || mode === 'waveform';
      const m = media.music;
      const artRgbArr = (m && m.artRgb) || [230, 179, 51];
      const artRgb = artRgbArr.join(',');
      const cs = getComputedStyle(document.documentElement);
      const hex = cs.getPropertyValue('--accent').trim().replace('#', '');
      const themeRgb = cs.getPropertyValue('--accent-rgb').trim()
        || (hex.length === 6 ? [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)].join(',') : '230,179,51');
      const waveRgb = tintWave ? artRgb : themeRgb;

      const card = h('div', 'sp-card sp-music', el);
      if (m && m.artRgb) {
        card.style.background = 'linear-gradient(155deg, rgba(' + artRgb + ', 0.24), rgba(var(--bg-rgb), 0.94))';
      }
      if (tintText) card.style.setProperty('--accent', 'rgb(' + artRgb + ')');

      const top = h('div', 'sp-music-top', card);
      const art = h('div', 'sp-music-art', top);
      if (m && m.artUrl) {
        const img = h('img', 'sp-music-art-img', art);
        load(img, m.artUrl);
      } else {
        art.innerHTML = icons.music;
      }
      const meta = h('div', 'sp-music-meta', top);
      h('div', 'sp-music-title', meta).textContent = (m && m.title) || 'Now Playing';
      h('div', 'sp-music-artist', meta).textContent = (m && m.artist) || 'Your Music Library';
      if (pref('musicTrackInfo')) h('div', 'sp-music-status', meta).textContent = (m && m.codec) || 'FLAC · 942 kbps · 2024';

      const lyric = h('div', 'sp-music-lyric', card);
      if (key === 'musicAutoLyrics' && !pref('musicAutoLyrics')) {
        h('div', 'sp-music-lyric-line', lyric).textContent = 'Lyrics closed until opened';
      } else if (key === 'musicLrclib') {
        h('div', 'sp-music-lyric-line' + (pref(key) ? ' active' : ''), lyric).textContent = pref(key) ? 'Lyrics found on lrclib.net' : 'No lyrics available for this track.';
      } else if (key === 'musicBlend' || key === 'musicBlendTime') {
        h('div', 'sp-music-lyric-line' + (pref('musicBlend') ? ' active' : ''), lyric).textContent = pref('musicBlend')
          ? 'The next song fades in over the last ' + pref('musicBlendTime') + ' seconds' : 'The next song starts when this one ends';
      } else {
        const l0 = (m && m.lyrics && m.lyrics[0]) || '♪  Playing from your library…';
        const l1 = (m && m.lyrics && m.lyrics[1]) || (m && m.album) || '';
        h('div', 'sp-music-lyric-line active', lyric).textContent = l0;
        if (l1) h('div', 'sp-music-lyric-line', lyric).textContent = l1;
      }

      const durMs = (m && m.durationMs) || 266000;
      const barRow = h('div', 'sp-music-bar-row', card);
      h('span', 'sp-music-time', barRow).textContent = clock(Math.floor(durMs * 0.46));
      if (waveOn) {
        const cvs = h('canvas', 'sp-music-wave', barRow);
        const w = 380, ht = 44, dpr = Math.min(2, window.devicePixelRatio || 1);
        cvs.width = w * dpr;
        cvs.height = ht * dpr;
        const ctx = cvs.getContext('2d');
        if (ctx) {
          ctx.scale(dpr, dpr);
          const sample = (m && m.levels) || [
            0.12, 0.24, 0.14, 0.36, 0.20, 0.48, 0.30, 0.62, 0.40, 0.78, 0.56, 0.88, 0.48, 0.94, 0.60, 0.72,
            0.36, 0.54, 0.28, 0.44, 0.64, 0.82, 0.50, 0.96, 0.70, 0.86, 0.44, 0.90, 0.62, 0.52, 0.34, 0.70,
            0.84, 0.56, 0.92, 0.66, 0.42, 0.60, 0.76, 0.48, 0.80, 0.58, 0.38, 0.26, 0.18, 0.12,
          ];
          const n = sample.length, cy = ht / 2, maxAmp = ht * 0.45, splitX = w * 0.46;
          const trace = () => {
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
              const x = (i / (n - 1)) * w;
              const y = cy - sample[i] * maxAmp;
              if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            for (let i = n - 1; i >= 0; i--) {
              const x = (i / (n - 1)) * w;
              const y = cy + sample[i] * maxAmp;
              ctx.lineTo(x, y);
            }
            ctx.closePath();
          };
          trace();
          ctx.fillStyle = 'rgba(' + waveRgb + ', 0.24)';
          ctx.fill();
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, splitX, ht);
          ctx.clip();
          trace();
          ctx.fillStyle = 'rgba(' + waveRgb + ', 0.85)';
          ctx.fill();
          ctx.restore();
          ctx.fillStyle = 'rgba(' + waveRgb + ', 0.32)';
          ctx.fillRect(0, cy - 0.75, w, 1.5);
          ctx.fillStyle = 'rgba(' + waveRgb + ', 0.65)';
          ctx.fillRect(0, cy - 0.75, splitX, 1.5);
        }
      } else {
        const plain = h('div', 'sp-music-plain', barRow);
        const pf = h('div', 'sp-music-plain-fill', plain);
        pf.style.width = '46%';
        pf.style.background = 'rgb(' + waveRgb + ')';
      }
      h('span', 'sp-music-time', barRow).textContent = clock(durMs);
      return;
    }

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

    if (key === 'scrollSpeed') {
      const smooth = pref('scrollSpeed') === 'smooth';
      const stage = h('div', 'sp-stage', el);
      const note = h('div', 'sp-hero-sub', stage);
      note.style.position = 'absolute';
      note.style.left = '24px';
      note.style.top = '12px';
      note.textContent = smooth ? 'Smooth · gentle glide (450 ms)' : 'Fast · snappy step (280 ms)';
      const makeStrip = (y, active, urls) => {
        const r = h('div', 'row' + (active ? ' active' : ''), stage);
        r.style.top = y + 'px';
        r.style.left = '24px';
        urls.forEach((u, i) => {
          const t = makeTile(100, 150, { cls: active && i === 0 ? 'mag0' : 'mag1', url: u });
          t.style.left = (i * 122) + 'px';
          t.style.top = '0';
          r.appendChild(t);
        });
      };
      makeStrip(52, true, [p0, p1, p2, p0]);
      makeStrip(218, false, [p2, p0, p1, p2]);
      return;
    }

    if (key === 'uiSoundsMode') {
      const mode = pref('uiSoundsMode');
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-title', card).textContent = mode === 'none' ? 'None' : mode === 'confirm' ? 'Enter / Back' : 'All';
      h('div', 'sp-muted', card).textContent = mode === 'none'
        ? 'Interface stays silent.'
        : mode === 'confirm'
          ? 'Plays on Enter and Back; silent while scrolling.'
          : 'Plays on arrows, Enter, Back and menus.';
      return;
    }

    if (key === 'transparencyEffects') {
      const vp = h('div', 'row-clip sp-row', el);
      vp.style.position = 'relative';
      vp.style.height = '380px';
      const xs = [-40, 146, 332, 518];
      const urls = [p0, p1, p2, p0];
      xs.forEach((x, i) => {
        const t = makeTile(164, 246, { cls: i === 1 ? 'mag0' : 'mag1', url: urls[i] });
        t.style.left = x + 'px';
        t.style.top = '66px';
        vp.appendChild(t);
      });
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

    if (key === 'ratingLogos' || key === 'ratingOrder' || key === 'homeRatingLogos' || key === 'homeRatingOrder') {
      const scope = key === 'homeRatingLogos' || key === 'homeRatingOrder' ? 'home' : 'detail';
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-title', card).textContent = 'Spirited Away';
      const row = h('div', 'ratings sp-ratings', card);
      const isMono = pref(scope === 'home' ? 'homeRatingLogos' : 'ratingLogos') === 'mono';
      const mono = isMono ? ' class="mono"' : '';
      const { order, hidden } = ratingConfig(scope);
      const samples = {
        rt: '<span class="rating rating-rtFresh"><img' + mono + ' src="img/ratings/rtFresh.png" alt="">96%</span>',
        imdb: '<span class="rating rating-imdb"><img' + mono + ' src="img/ratings/imdb.png" alt="">8.6</span>',
        tmdb: '<span class="rating rating-tmdb"><img' + mono + ' src="img/ratings/tmdb.png" alt="">85%</span>',
        oscars: '<span class="rating rating-oscar">' + (isMono ? icons.statuetteMono : icons.statuette) + '×1</span>',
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

    if (key === 'singleSeasonPoster') {
      const stage = h('div', 'sp-stage', el);
      const showPoster = pref('singleSeasonPoster');
      const heading = h('div', 'sp-label', stage);
      heading.style.position = 'absolute';
      heading.style.left = '44px';
      heading.style.top = '34px';
      heading.textContent = showPoster ? 'Seasons' : 'Episodes';
      if (showPoster) {
        const posterUrl = (media.shows && media.shows[0]) || (ep && ep.series) || p0;
        const poster = makeTile(160, 240, { url: posterUrl, cap: 'Season 1', sub: '8 episodes', focus: true });
        poster.style.left = '44px';
        poster.style.top = '72px';
        stage.appendChild(poster);
      } else {
        const e1 = makeTile(260, 146, { url: ep && ep.thumb, ep: 'E1', cap: (ep && ep.title) || 'Pilot', focus: true });
        e1.style.left = '44px';
        e1.style.top = '90px';
        stage.appendChild(e1);
        const e2 = makeTile(260, 146, { url: ep && ep.thumb, ep: 'E2', cap: 'Episode 2' });
        e2.style.left = '336px';
        e2.style.top = '90px';
        stage.appendChild(e2);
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

    if (key === 'homeLogo' || key === 'shelvesInBar' || key === 'topBarOnHome') {
      const card = h('div', 'sp-card', el);
      h('div', 'sp-card-eyebrow', card).textContent = 'Top bar';
      if (key === 'topBarOnHome' && pref('topBarOnHome') === 'hide') {
        const bar = h('div', 'sp-topbar', card);
        bar.style.justifyContent = 'center';
        const line = h('div', '', bar);
        line.style.cssText = 'width:120px;height:6px;border-radius:0 0 6px 6px;background:var(--accent);box-shadow:0 0 18px var(--accent-glow);';
        h('div', 'sp-muted', card).textContent = 'Tucked behind the top line until you press ▲';
        return;
      }
      if (pref('homeLogo')) {
        const lg = h('img', 'sp-logo-img', h('div', 'sp-topbar', card));
        lg.src = 'img/jflix-logo.png';
        lg.alt = 'J-FLIX';
      }
      const bar = h('div', 'sp-topbar-tab', card);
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

    if (key === 'heroCarousel' || key === 'carouselAction') {
      const wrap = h('div', 'sp-home-wrap', el);
      const listItems = media.items.length ? media.items : [{ url: p0 }, { url: p1 }, { url: p2 }];
      if (key === 'carouselAction' || pref('heroCarousel')) {
        const feat = listItems.find(x => x.art) || listItems[0];
        const hero = h('div', 'sp-hero-box', wrap);
        const img = h('img', 'tile-img', hero);
        if (feat && (feat.art || feat.url)) load(img, feat.art || feat.url);
        const overlay = h('div', 'sp-hero-info', hero);
        h('div', 'sp-hero-title', overlay).textContent = (feat && feat.title) || 'Featured';
        if (key === 'carouselAction') {
          h('div', 'sp-hero-sub', overlay).textContent = pref('carouselAction') === 'play' ? 'OK → Play' : 'OK → Open details';
        }
        const dots = h('div', 'sp-hero-dots', overlay);
        [1, 0, 0, 0].forEach(on => h('i', on ? 'on' : '', dots));
      }
      if (key === 'carouselAction') return;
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

    if (key === 'sleeves') {
      const box = h('div', 'sp-player', el);
      const img = h('img', 'tile-img', box);
      if (frameArt) load(img, frameArt);
      applySleeve(h('div', '', box), !pref('sleeves') ? 'off' : pref('sleeve') === 'off' ? 'projector' : pref('sleeve'));
      h('div', 'sp-line-note', el).textContent = pref('sleeves') ? 'While a video plays: Options (the gear), then Sleeves.' : 'The picture as it is.';
      return;
    }

    if (key === 'endsAt' || key === 'episodeDate') {
      const card = h('div', 'sp-line-card', el);
      if (key === 'endsAt') {
        const mins = pref('endsAt') === 'credits' ? 90 : 97;
        h('div', 'sp-line-main', card).textContent = (pref('endsAt') === 'credits' ? 'Credits roll at ' : 'Ends at ') + timeOfDay(new Date(Date.now() + mins * 60000));
        h('div', 'sp-line-sub', card).textContent = pref('endsAt') === 'credits' ? 'Leaves out 7 minutes of credits' : 'Counts 7 minutes of credits';
      } else {
        h('div', 'sp-line-main', card).textContent = (ep && ep.title) || 'The First Episode';
        h('div', 'sp-line-sub', card).textContent = 'S1 · E1 · ' + releaseDate('2024-03-12') + ' · 52m';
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
        const bot = h('div', 'sp-osd sp-osd-bot', box);
        const tags = h('div', 'sp-osd-tags', bot);
        ['4K HDR', 'English · EAC3 5.1', 'CC · English'].forEach(t => h('span', 'sp-tag', tags).textContent = t);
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
          const slg = h('img', 'sp-saver-logo-img', bounceY);
          slg.src = 'img/jflix-logo.png';
          slg.alt = 'J-FLIX';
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
          if (!(layout === 'collage' && (style === 'posters' || style === 'photos'))) {
            h('span', 'sp-saver-title', foot).textContent = (photoItems[0] && photoItems[0].title) || 'Spirited Away';
          }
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

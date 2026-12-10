// Music playback: plays tracks via HTML5 <audio> (works on both Tizen 6.0+
// and desktop browsers without taking over the video plane). Direct-plays the
// file first, falling back to Plex's audio transcode if the codec isn't
// supported natively or the direct stream stalls.
import { addClock } from '../ui/clock.js';
import { h, setText, setTransform, toggleClass, fitText } from '../util/dom.js';
import { useAmbience } from '../ui/backdrop.js';
import { serverOf } from '../session.js';
import { clock, uuid } from '../util/format.js';
import * as icons from '../ui/icons.js';
import * as router from '../router.js';
import { log, warn, error } from '../util/log.js';
import { stopTheme } from '../ui/themeMusic.js';
import { showMenu } from '../ui/menu.js';
import { clearArtistListened } from '../ui/tile.js';

const TIMELINE_MS = 10000;
const LOAD_TIMEOUT_MS = 4000;
const SEEK_STEP = 10; // seconds (for remote FF/RW keys)
const SCRUB_STEP = 5; // seconds per press on the progress bar
const SEEK_COMMIT_MS = 600;
const LYRICS_SCROLL_STEP = 180;
const PRELOAD_COUNT = 5;

const AUDIO_MIME = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
  vorbis: 'audio/ogg',
  opus: 'audio/ogg; codecs="opus"',
  wav: 'audio/wav',
  pcm: 'audio/wav',
  webm: 'audio/webm',
};
const UNSUPPORTED_CODECS = { alac: 1, wma: 1, wmav2: 1, wmapro: 1, aiff: 1, ape: 1, dsd: 1, dsf: 1 };

function parsePlexJsonLyrics(raw) {
  let json;
  try { json = JSON.parse(raw); } catch (e) { return null; }
  const mc = json && (json.MediaContainer || json);
  const lyrics = mc && Array.isArray(mc.Lyrics) ? mc.Lyrics[0] : null;
  if (!lyrics || !Array.isArray(lyrics.Line)) return null;
  const timed = !!(lyrics.timed || lyrics.Line.some(l => l.startOffset != null));
  const lines = [];
  for (const l of lyrics.Line) {
    const text = Array.isArray(l.Span)
      ? l.Span.map(s => s.text || '').join('').trim()
      : String(l.text || '').trim();
    if (!text) continue;
    if (timed) lines.push({ time: Math.max(0, (Number(l.startOffset) || 0) / 1000), text });
    else lines.push({ text });
  }
  if (timed) lines.sort((a, b) => a.time - b.time);
  return lines.length ? { timed, lines } : null;
}

function parsePlexXmlLyrics(raw) {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(raw, 'text/xml');
  const lineNodes = doc.getElementsByTagName('Line');
  if (!lineNodes || !lineNodes.length) return null;
  const lyricsNode = doc.getElementsByTagName('Lyrics')[0];
  let timed = !!(lyricsNode && lyricsNode.getAttribute('timed') === '1');
  const lines = [];
  for (let i = 0; i < lineNodes.length; i++) {
    const node = lineNodes[i];
    const startAttr = node.getAttribute('startOffset');
    if (startAttr != null) timed = true;
    const spans = node.getElementsByTagName('Span');
    let text = '';
    if (spans && spans.length) {
      for (let j = 0; j < spans.length; j++) text += spans[j].getAttribute('text') || spans[j].textContent || '';
    } else {
      text = node.getAttribute('text') || node.textContent || '';
    }
    text = text.trim();
    if (!text) continue;
    if (timed) lines.push({ time: Math.max(0, (Number(startAttr) || 0) / 1000), text });
    else lines.push({ text });
  }
  if (timed) lines.sort((a, b) => a.time - b.time);
  return lines.length ? { timed, lines } : null;
}

function parseLrc(text) {
  const lines = [];
  let offsetSec = 0;
  const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const wordTagRe = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;
  for (const raw of text.split(/\r?\n/)) {
    const off = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(raw.trim());
    if (off) { offsetSec = parseInt(off[1], 10) / 1000; continue; }
    let m;
    const times = [];
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(raw)) !== null) {
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) / 1000 : 0;
      times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
    }
    if (!times.length) continue;
    const body = raw.replace(tagRe, '').replace(wordTagRe, '').replace(/\s+/g, ' ').trim();
    if (!body) continue;
    for (const time of times) lines.push({ time: Math.max(0, time + offsetSec), text: body });
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function parseLyrics(raw, stream) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.charAt(0) === '{') {
    try {
      JSON.parse(trimmed);
      return parsePlexJsonLyrics(trimmed);
    } catch (e) { /* not JSON */ }
  }
  if (trimmed.charAt(0) === '<' && /<(MediaContainer|Lyrics|Line)\b/i.test(trimmed)) {
    return parsePlexXmlLyrics(trimmed);
  }
  const isTimed = !!(stream && stream.timed && String(stream.timed) !== '0')
    || (stream && (stream.format === 'lrc' || stream.codec === 'lrc'))
    || /\[\d{1,3}:\d{2}/.test(trimmed);
  if (isTimed) {
    const lines = parseLrc(trimmed);
    if (lines.length) return { timed: true, lines };
  }
  const metaTagRe = /^\[(ti|ar|al|au|by|length|offset|re|ve):.*\]$/i;
  const wordTagRe = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;
  const lines = trimmed.split(/\r?\n/)
    .filter(s => !metaTagRe.test(s.trim()))
    .map(s => ({ text: s.replace(wordTagRe, '').trim() }));
  while (lines.length && !lines[0].text) lines.shift();
  while (lines.length && !lines[lines.length - 1].text) lines.pop();
  return lines.length ? { timed: false, lines } : null;
}

export function MusicPlayerScreen(initial, { queue = [], history = [] } = {}) {
  stopTheme(true);
  const el = h('div', 'screen music-player');
  const ambience = useAmbience(initial.UltraBlurColors);
  const pageClock = addClock(el, { page: true });

  const layout = h('div', 'mp-layout', el);
  const main = h('div', 'mp-main', layout);
  const artWrap = h('div', 'mp-art-wrap', main);
  const artImg = h('img', 'mp-art', artWrap);
  artImg.alt = '';

  const info = h('div', 'mp-info', main);
  const titleEl = h('h1', 'mp-title', info);
  const artistEl = h('div', 'mp-artist', info);
  const albumEl = h('div', 'mp-album', info);
  const statusEl = h('div', 'mp-status', info);

  const barWrap = h('div', 'mp-bar-wrap', info);
  const timeEl = h('span', 'mp-time', barWrap);
  const bar = h('div', 'mp-bar', barWrap);
  const fill = h('div', 'mp-bar-fill', bar);
  const knob = h('div', 'mp-bar-knob', bar);
  const durEl = h('span', 'mp-time', barWrap);

  const controlsEl = h('div', 'mp-controls', info);
  const upNextEl = h('div', 'mp-upnext', info);

  const lyricsPane = h('div', 'mp-lyrics', layout);
  const lyricsTrack = h('div', 'mp-lyrics-track', lyricsPane);
  const lyricsStatus = h('div', 'mp-lyrics-status', lyricsPane);

  const audio = document.createElement('audio');
  audio.preload = 'auto';
  el.appendChild(audio);

  let tracks = history.concat([initial], queue);
  let index = history.length;
  let playing = false;
  let repeat = 'off'; // 'off' | 'all' | 'one'
  let alive = true;
  let openGen = 0;
  let playSession = uuid();
  let triedTranscode = false;
  let retriedDirect = false;
  let loadStartedAt = 0;
  let loadTimer = 0;
  let timelineTimer = 0;
  let zone = 'controls'; // 'controls' | 'bar'
  let btnIndex = 1; // Play/Pause

  // Scrubbing on the progress bar (same deferred-commit feel as video player).
  let seekTarget = null; // seconds
  let seekTimer = 0;

  let lyricsOpen = false;
  let hasLyrics = null; // null (checking) | true | false
  let lyricsKey = '';
  let lyricsData = null; // { timed, lines }
  let lyricsEls = [];
  let activeLyric = -1;
  let lyricsScroll = 0;
  let manualScrollUntil = 0;
  let lyricsCloseTimer = 0;
  const lyricsCache = new Map();

  // Background preloading of the next PRELOAD_COUNT tracks (metadata + audio buffer).
  const preloaded = new Map(); // ratingKey -> HTMLAudioElement
  let preloadedForGen = -1;

  const current = () => tracks[index];

  const controls = [
    { id: 'prev', icon: () => icons.chevronLeft, run: () => prevTrack() },
    { id: 'play', icon: () => (playing ? icons.pause : icons.play), primary: true, run: () => togglePlay() },
    { id: 'next', icon: () => icons.chevronRight, run: () => nextTrack() },
    { id: 'repeat', icon: () => icons.restart, badge: () => (repeat === 'one' ? '1' : ''), active: () => repeat !== 'off', run: () => cycleRepeat() },
    { id: 'lyrics', icon: () => icons.page, active: () => lyricsOpen, disabled: () => hasLyrics === false, run: () => toggleLyrics() },
    { id: 'queue', icon: () => icons.list, run: () => openQueue() },
  ];

  const btnEls = controls.map(c => {
    const b = h('div', 'btn ' + (c.primary ? 'mp-play-btn' : 'mp-icon-btn'), controlsEl);
    b.iconEl = h('span', 'tool-ico', b);
    b.badgeEl = c.badge ? h('i', 'mp-btn-badge', b) : null;
    return b;
  });

  function renderControls() {
    toggleClass(barWrap, 'focus', zone === 'bar');
    controls.forEach((c, i) => {
      const b = btnEls[i];
      const ico = c.icon();
      if (b._ico !== ico) { b._ico = ico; b.iconEl.innerHTML = ico; }
      if (b.badgeEl) setText(b.badgeEl, c.badge());
      toggleClass(b, 'on', !!(c.active && c.active()));
      toggleClass(b, 'disabled', !!(c.disabled && c.disabled()));
      toggleClass(b, 'focus', zone === 'controls' && i === btnIndex);
    });
  }

  function renderTrackInfo(t) {
    const srv = serverOf(t);
    setText(titleEl, t.title || '');
    fitText(titleEl, lyricsOpen ? 44 : 58, 30);
    setText(artistEl, t.originalTitle || t.grandparentTitle || '');
    setText(albumEl, [t.parentTitle, t.year].filter(Boolean).join('  ·  '));
    const thumb = t.thumb || t.parentThumb || t.grandparentThumb;
    if (thumb) artImg.src = srv.image(thumb, 600, 600);
    ambience.set(t.UltraBlurColors);
    const next = tracks[index + 1];
    setText(upNextEl, next ? 'Up next:  ' + next.title + (next.grandparentTitle ? '  ·  ' + next.grandparentTitle : '') : '');
  }

  function durationSec() {
    if (audio.duration && isFinite(audio.duration)) return audio.duration;
    const t = current();
    return t && t.duration ? t.duration / 1000 : 0;
  }

  function updateProgress(overrideSec) {
    const curSec = overrideSec != null ? overrideSec : (seekTarget != null ? seekTarget : (audio.currentTime || 0));
    const durSec = durationSec();
    const curMs = Math.floor(curSec * 1000);
    const durMs = Math.floor(durSec * 1000);
    setText(timeEl, clock(curMs));
    setText(durEl, durMs ? clock(durMs) : '--:--');
    const pct = durSec > 0 ? Math.min(100, Math.max(0, (curSec / durSec) * 100)) : 0;
    fill.style.width = pct.toFixed(2) + '%';
    knob.style.left = pct.toFixed(2) + '%';
  }

  function commitSeek() {
    clearTimeout(seekTimer);
    seekTimer = 0;
    if (seekTarget == null) return;
    const target = seekTarget;
    seekTarget = null;
    if (isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Math.max(0, Math.min(audio.duration, target));
    }
    updateProgress();
    syncLyrics(true);
  }

  function cancelSeek() {
    clearTimeout(seekTimer);
    seekTimer = 0;
    seekTarget = null;
    updateProgress();
  }

  function scrubBy(dir) {
    const dur = durationSec();
    if (!dur) return;
    const from = seekTarget != null ? seekTarget : (audio.currentTime || 0);
    seekTarget = Math.max(0, Math.min(Math.max(0, dur - 1), from + dir * SCRUB_STEP));
    updateProgress(seekTarget);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(commitSeek, SEEK_COMMIT_MS);
  }

  function reportTimeline(state) {
    const t = current();
    if (!t || !t.ratingKey) return;
    const srv = serverOf(t);
    const curMs = Math.floor((audio.currentTime || 0) * 1000);
    const durMs = Math.floor(durationSec() * 1000);
    if (srv && srv.timeline) {
      srv.timeline({
        ratingKey: t.ratingKey,
        key: '/library/metadata/' + t.ratingKey,
        state,
        time: curMs,
        duration: durMs,
        'X-Plex-Session-Identifier': playSession,
      }).catch(() => {});
    }
  }

  function clearLoadTimer() {
    if (loadTimer) { clearTimeout(loadTimer); loadTimer = 0; }
  }

  function disposePreload(elAudio) {
    if (!elAudio) return;
    elAudio.pause();
    elAudio.removeAttribute('src');
    elAudio.load();
  }

  function clearPreloads() {
    for (const a of preloaded.values()) disposePreload(a);
    preloaded.clear();
  }

  // Preload metadata, artwork, and audio buffers for the next PRELOAD_COUNT tracks.
  function preloadUpcoming(gen) {
    if (!alive || gen !== openGen || preloadedForGen === gen) return;
    preloadedForGen = gen;
    const upcomingIndices = [];
    for (let offset = 1; offset <= PRELOAD_COUNT; offset++) {
      let ti = index + offset;
      if (ti >= tracks.length) {
        if (repeat === 'all' && tracks.length > 1) ti = ti % tracks.length;
        else break;
      }
      if (ti === index || upcomingIndices.includes(ti)) continue;
      upcomingIndices.push(ti);
    }
    const keepKeys = new Set(upcomingIndices.map(ti => String(tracks[ti].ratingKey)));
    for (const [k, a] of preloaded.entries()) {
      if (!keepKeys.has(k)) {
        disposePreload(a);
        preloaded.delete(k);
      }
    }
    upcomingIndices.forEach(async ti => {
      let t = tracks[ti];
      if (!t || !t.ratingKey) return;
      const key = String(t.ratingKey);
      const srv = serverOf(t);
      const thumb = t.thumb || t.parentThumb || t.grandparentThumb;
      if (thumb) new Image().src = srv.image(thumb, 600, 600);
      let part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
      if (!part || !part.key) {
        try {
          const full = await srv.metadata(t.ratingKey);
          if (!alive || gen !== openGen) return;
          if (full) {
            tracks[ti] = full;
            t = full;
            part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
          }
        } catch (e) {
          return;
        }
      }
      if (!alive || gen !== openGen || !part || !part.key || preloaded.has(key)) return;
      const a = document.createElement('audio');
      a.preload = 'auto';
      a.src = srv.url(part.key);
      preloaded.set(key, a);
    });
  }

  async function fallbackTranscode(gen) {
    const t = current();
    if (!alive || gen !== openGen || !t || triedTranscode) return;
    triedTranscode = true;
    clearLoadTimer();
    warn('music direct play failed after ' + Math.round(performance.now() - loadStartedAt) + 'ms, falling back to transcode');
    setText(statusEl, 'Transcoding…');
    const srv = serverOf(t);
    const tUrl = srv.audioTranscodeUrl(t, { session: playSession });
    await srv.transcodeDecision(tUrl).catch(() => {});
    if (!alive || gen !== openGen) return;
    audio.src = tUrl;
    audio.play().catch(e => {
      if (!alive || gen !== openGen) return;
      warn('audio transcode play failed', e.message);
    });
  }

  function armLoadTimer(gen, directUrl) {
    clearLoadTimer();
    loadTimer = setTimeout(() => {
      loadTimer = 0;
      if (!alive || gen !== openGen || playing || audio.readyState >= 3) return;
      const elapsed = Math.round(performance.now() - loadStartedAt);
      if (!retriedDirect && !triedTranscode) {
        retriedDirect = true;
        warn('music direct play stalled at ' + elapsed + 'ms (net=' + audio.networkState + ' ready=' + audio.readyState + '), retrying');
        audio.src = directUrl;
        audio.play().catch(e => warn('audio retry failed', e.message));
        armLoadTimer(gen, directUrl);
        return;
      }
      if (!triedTranscode) {
        fallbackTranscode(gen);
        return;
      }
      setText(statusEl, 'Could not play this track.');
    }, LOAD_TIMEOUT_MS);
  }

  function clearLyricsView(msg) {
    lyricsTrack.innerHTML = '';
    lyricsEls = [];
    activeLyric = -1;
    lyricsScroll = 0;
    toggleClass(lyricsPane, 'scrolled', false);
    setTransform(lyricsTrack, 'translateY(0px)');
    setText(lyricsStatus, msg || '');
  }

  function renderLyricsData(data) {
    lyricsData = data;
    lyricsTrack.innerHTML = '';
    lyricsEls = [];
    activeLyric = -1;
    lyricsScroll = 0;
    toggleClass(lyricsPane, 'scrolled', false);
    setTransform(lyricsTrack, 'translateY(0px)');
    if (!data || !data.lines.length) {
      setText(lyricsStatus, 'No lyrics available for this track.');
      return;
    }
    setText(lyricsStatus, '');
    lyricsEls = data.lines.map(line => {
      const cls = 'mp-lyric-line' + (data.timed ? '' : ' plain') + (!line.text ? ' gap' : '');
      const row = h('div', cls, lyricsTrack);
      row.textContent = line.text;
      return row;
    });
    if (data.timed) syncLyrics(true);
  }

  function scrollLyricsTo(y) {
    const maxScroll = Math.max(0, lyricsTrack.scrollHeight - lyricsPane.clientHeight + 40);
    lyricsScroll = Math.max(0, Math.min(maxScroll, y));
    toggleClass(lyricsPane, 'scrolled', lyricsScroll > 2);
    setTransform(lyricsTrack, 'translateY(' + (-lyricsScroll) + 'px)');
  }

  function syncLyrics(force) {
    if (!lyricsOpen || !lyricsData || !lyricsData.timed || !lyricsEls.length) return;
    const now = (audio.currentTime || 0) + 0.15;
    let at = -1;
    const lines = lyricsData.lines;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time <= now) at = i;
      else break;
    }
    if (!force && at === activeLyric) return;
    activeLyric = at;
    lyricsEls.forEach((row, i) => {
      toggleClass(row, 'active', i === at);
      toggleClass(row, 'past', at >= 0 && i < at);
    });
    if (at >= 0 && (force || Date.now() > manualScrollUntil)) {
      const row = lyricsEls[at];
      const target = row.offsetTop - (lyricsPane.clientHeight - row.offsetHeight) * 0.42;
      scrollLyricsTo(target);
    }
  }

  async function fetchLyrics(t, gen) {
    if (!t || !t.ratingKey) {
      hasLyrics = false;
      renderControls();
      if (lyricsOpen) clearLyricsView('No lyrics available for this track.');
      return;
    }
    const key = String(t.ratingKey);
    lyricsKey = key;
    if (lyricsCache.has(key)) {
      const cached = lyricsCache.get(key);
      hasLyrics = !!(cached && cached.lines && cached.lines.length);
      renderControls();
      if (lyricsOpen) renderLyricsData(cached);
      return;
    }
    hasLyrics = null;
    renderControls();
    if (lyricsOpen) {
      lyricsData = null;
      clearLyricsView('Loading lyrics…');
    }
    const srv = serverOf(t);
    let part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
    if (!part || !part.Stream) {
      try {
        const full = await srv.metadata(t.ratingKey);
        if (!alive || gen !== openGen) return;
        if (full) {
          tracks[index] = full;
          t = full;
          part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
        }
      } catch (e) {
        if (!alive || gen !== openGen) return;
        warn('lyrics metadata failed', e.message);
      }
    }
    const streams = (part && part.Stream) || [];
    const lyricStream = streams.find(s => s.streamType === 4 && s.key);
    if (!lyricStream) {
      lyricsCache.set(key, null);
      hasLyrics = false;
      renderControls();
      if (lyricsOpen) renderLyricsData(null);
      return;
    }
    try {
      const raw = await srv.text(lyricStream.key);
      if (!alive || gen !== openGen) return;
      const parsed = parseLyrics(raw, lyricStream);
      lyricsCache.set(key, parsed);
      hasLyrics = !!(parsed && parsed.lines.length);
      renderControls();
      if (lyricsOpen) renderLyricsData(parsed);
    } catch (e) {
      if (!alive || gen !== openGen) return;
      warn('lyrics load failed', e.message);
      hasLyrics = false;
      renderControls();
      if (lyricsOpen) clearLyricsView('Could not load lyrics.');
    }
  }

  function toggleLyrics() {
    if (!lyricsOpen && hasLyrics === false) return;
    clearTimeout(lyricsCloseTimer);
    lyricsOpen = !lyricsOpen;
    renderControls();
    const t = current();
    if (lyricsOpen) {
      toggleClass(el, 'lyrics-closing', true);
      lyricsCloseTimer = setTimeout(() => {
        if (!lyricsOpen || !alive) return;
        toggleClass(el, 'lyrics-open', true);
        if (t) fitText(titleEl, 44, 30);
        if (t) {
          const key = String(t.ratingKey);
          if (lyricsCache.has(key)) renderLyricsData(lyricsCache.get(key));
          else if (lyricsKey !== key) fetchLyrics(t, openGen);
          else clearLyricsView('Loading lyrics…');
        }
        requestAnimationFrame(() => {
          if (!lyricsOpen || !alive) return;
          toggleClass(el, 'lyrics-closing', false);
          toggleClass(el, 'lyrics-vis', true);
        });
      }, 150);
    } else {
      toggleClass(el, 'lyrics-vis', false);
      toggleClass(el, 'lyrics-closing', true);
      lyricsCloseTimer = setTimeout(() => {
        if (lyricsOpen || !alive) return;
        toggleClass(el, 'lyrics-open', false);
        if (t) fitText(titleEl, 58, 30);
        requestAnimationFrame(() => {
          if (lyricsOpen || !alive) return;
          toggleClass(el, 'lyrics-closing', false);
        });
      }, 170);
    }
  }

  async function loadTrack(i) {
    if (!alive || i < 0 || i >= tracks.length) return;
    index = i;
    const gen = ++openGen;
    playSession = uuid();
    triedTranscode = false;
    retriedDirect = false;
    playing = false;
    cancelSeek();
    hasLyrics = null;
    lyricsKey = '';
    lyricsData = null;
    clearLoadTimer();
    let t = current();
    renderTrackInfo(t);
    setText(statusEl, 'Loading…');
    updateProgress();
    renderControls();

    const srv = serverOf(t);
    let part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
    if (!part || !part.key) {
      try {
        const full = await srv.metadata(t.ratingKey);
        if (!alive || gen !== openGen) return;
        if (full) {
          tracks[index] = full;
          t = full;
          part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
        }
      } catch (e) {
        if (!alive || gen !== openGen) return;
        error('track metadata failed', e);
        setText(statusEl, 'Could not load track.');
        return;
      }
    }
    if (!part || !part.key) {
      setText(statusEl, 'No playable audio file found.');
      return;
    }
    const media = t.Media && t.Media[0];
    const codec = String((media && media.audioCodec) || (part && part.container) || '').toLowerCase();
    const mime = AUDIO_MIME[codec];
    const canDirect = !UNSUPPORTED_CODECS[codec] && (!mime || audio.canPlayType(mime) !== '');
    loadStartedAt = performance.now();
    if (!canDirect) {
      log('music codec unsupported for direct play, transcoding', t.title, codec);
      fallbackTranscode(gen);
    } else {
      const url = srv.url(part.key);
      log('music direct play', t.title, codec);
      audio.src = url;
      armLoadTimer(gen, url);
      audio.play().catch(e => {
        if (!alive || gen !== openGen) return;
        warn('audio play failed', e.message);
      });
    }
    fetchLyrics(t, gen);
  }

  function togglePlay() {
    if (audio.paused) audio.play().catch(e => warn('audio play failed', e.message));
    else audio.pause();
  }

  function nextTrack() {
    if (index + 1 < tracks.length) loadTrack(index + 1);
    else if (repeat === 'all' && tracks.length) loadTrack(0);
  }

  function prevTrack() {
    if (audio.currentTime > 3) { audio.currentTime = 0; updateProgress(); syncLyrics(true); return; }
    if (index > 0) loadTrack(index - 1);
    else if (repeat === 'all' && tracks.length) loadTrack(tracks.length - 1);
  }

  function cycleRepeat() {
    repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
    renderControls();
  }

  function openQueue() {
    showMenu({
      title: 'Queue',
      subtitle: tracks.length + (tracks.length === 1 ? ' track' : ' tracks'),
      focus: index,
      items: tracks.map((t, i) => ({
        icon: i === index ? icons.play : icons.music,
        label: (i + 1) + '.  ' + t.title,
        end: t.duration ? clock(t.duration) : '',
        className: 'queue-row' + (i === index ? ' queue-playing' : ''),
        run: () => loadTrack(i),
      })),
    });
  }

  audio.addEventListener('canplay', () => {
    if (alive) clearLoadTimer();
  });
  audio.addEventListener('stalled', () => {
    if (alive) warn('music audio stalled (net=' + audio.networkState + ' ready=' + audio.readyState + ')');
  });
  audio.addEventListener('playing', () => {
    if (!alive) return;
    clearLoadTimer();
    playing = true;
    setText(statusEl, triedTranscode ? 'Transcoding' : 'Direct Play');
    renderControls();
    reportTimeline('playing');
    preloadUpcoming(openGen);
  });
  audio.addEventListener('pause', () => {
    if (!alive) return;
    playing = false;
    renderControls();
    reportTimeline('paused');
  });
  audio.addEventListener('timeupdate', () => {
    if (!alive) return;
    if (seekTarget == null) updateProgress();
    syncLyrics(false);
  });
  audio.addEventListener('ended', () => {
    if (!alive) return;
    const t = current();
    if (t && t.grandparentRatingKey) clearArtistListened(t.grandparentRatingKey);
    if (t && t.parentRatingKey) clearArtistListened(t.parentRatingKey);
    reportTimeline('stopped');
    if (repeat === 'one') {
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    if (index + 1 < tracks.length) loadTrack(index + 1);
    else if (repeat === 'all' && tracks.length) loadTrack(0);
    else { playing = false; renderControls(); }
  });
  audio.addEventListener('error', () => {
    if (!alive) return;
    const code = audio.error ? audio.error.code : 0;
    warn('music audio error code=' + code + ' net=' + audio.networkState + ' ready=' + audio.readyState);
    clearLoadTimer();
    if (!triedTranscode) {
      fallbackTranscode(openGen);
      return;
    }
    playing = false;
    setText(statusEl, 'Could not play this track.');
    renderControls();
  });

  timelineTimer = setInterval(() => {
    if (alive && playing) reportTimeline('playing');
  }, TIMELINE_MS);

  loadTrack(index);

  return {
    el,
    name: 'musicplayer',
    onShow() { ambience.restore(); renderControls(); },
    onKey(action) {
      if (zone === 'bar') {
        switch (action) {
          case 'left': scrubBy(-1); return true;
          case 'right': scrubBy(1); return true;
          case 'enter': commitSeek(); return true;
          case 'down':
            commitSeek();
            zone = 'controls';
            renderControls();
            return true;
          case 'back':
            cancelSeek();
            zone = 'controls';
            renderControls();
            return true;
          case 'up':
            if (lyricsOpen) { manualScrollUntil = Date.now() + 4000; scrollLyricsTo(lyricsScroll - LYRICS_SCROLL_STEP); return true; }
            return true;
          case 'play': if (audio.paused) togglePlay(); return true;
          case 'pause': if (!audio.paused) togglePlay(); return true;
          case 'playpause': togglePlay(); return true;
          case 'next': nextTrack(); return true;
          case 'prev': prevTrack(); return true;
          case 'stop': router.back(); return true;
        }
        return false;
      }
      switch (action) {
        case 'left': btnIndex = Math.max(0, btnIndex - 1); renderControls(); return true;
        case 'right': btnIndex = Math.min(controls.length - 1, btnIndex + 1); renderControls(); return true;
        case 'up':
          zone = 'bar';
          renderControls();
          return true;
        case 'down':
          if (lyricsOpen) { manualScrollUntil = Date.now() + 4000; scrollLyricsTo(lyricsScroll + LYRICS_SCROLL_STEP); return true; }
          return false;
        case 'enter': controls[btnIndex].run(); return true;
        case 'play': if (audio.paused) togglePlay(); return true;
        case 'pause': if (!audio.paused) togglePlay(); return true;
        case 'playpause': togglePlay(); return true;
        case 'next': nextTrack(); return true;
        case 'prev': prevTrack(); return true;
        case 'ff': if (isFinite(audio.duration)) { audio.currentTime = Math.min(audio.duration, audio.currentTime + SEEK_STEP); updateProgress(); syncLyrics(true); } return true;
        case 'rw': audio.currentTime = Math.max(0, audio.currentTime - SEEK_STEP); updateProgress(); syncLyrics(true); return true;
        case 'stop': router.back(); return true;
        case 'back':
          if (lyricsOpen) { toggleLyrics(); return true; }
          return false;
      }
      return false;
    },
    destroy() {
      alive = false;
      clearLoadTimer();
      clearTimeout(seekTimer);
      clearTimeout(lyricsCloseTimer);
      clearInterval(timelineTimer);
      clearPreloads();
      reportTimeline('stopped');
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      pageClock.stop();
    },
  };
}

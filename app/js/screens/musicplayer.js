// Music playback: plays tracks via HTML5 <audio> (works on both Tizen 6.0+
// and desktop browsers without taking over the video plane). Direct-plays the
// file first, falling back to Plex's audio transcode if the codec isn't
// supported natively or the direct stream stalls.
import { addClock } from '../ui/clock.js';
import { h, setText, setTransform, toggleClass, fitText } from '../util/dom.js';
import { useAmbience } from '../ui/backdrop.js';
import { onUserChange, serverOf } from '../session.js';
import { clock, uuid } from '../util/format.js';
import * as icons from '../ui/icons.js';
import * as router from '../router.js';
import { log, warn, error } from '../util/log.js';
import { stopTheme } from '../ui/themeMusic.js';
import { showMenu, relabel } from '../ui/menu.js';
import { createBlend } from '../player/blend.js';
import { lrclibLyrics } from '../plex/lrclib.js';
import { clearArtistListened } from '../ui/tile.js';
import { pref } from '../util/prefs.js';

const TIMELINE_MS = 10000;
const LOAD_TIMEOUT_MS = 1800;
const SEEK_STEP = 10; // seconds (for remote FF/RW keys)
const SCRUB_STEP = 5; // seconds per press on the progress bar
const SEEK_COMMIT_MS = 600;
const LYRICS_SCROLL_STEP = 180;
const PRELOAD_COUNT = 1;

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

export function parseLyrics(raw, stream) {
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

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = t => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [Math.round(hue(h + 1 / 3) * 255), Math.round(hue(h) * 255), Math.round(hue(h - 1 / 3) * 255)];
}

// Keep an extracted album colour vivid and true to the cover on the dark backdrop.
function polishArtColor(r, g, b) {
  const [h, s, l] = rgbToHsl(r, g, b);
  const ns = s < 0.12 ? s : Math.min(0.95, Math.max(0.55, s * 1.1));
  const nl = Math.min(0.72, Math.max(0.52, l));
  return hslToRgb(h, ns, nl);
}

// Fallback colour from Plex's UltraBlurColors when pixel sampling isn't available.
export function artTint(colors) {
  if (!colors) return null;
  const hexes = [colors.topLeft, colors.topRight, colors.bottomLeft, colors.bottomRight].filter(Boolean);
  let best = null;
  let bestScore = -1;
  for (const raw of hexes) {
    const s = String(raw).replace('#', '');
    if (s.length !== 6) continue;
    const r = parseInt(s.slice(0, 2), 16);
    const g = parseInt(s.slice(2, 4), 16);
    const b = parseInt(s.slice(4, 6), 16);
    if (isNaN(r) || isNaN(g) || isNaN(b)) continue;
    const [, sat, lit] = rgbToHsl(r, g, b);
    // Strongly prefer saturated, non-neutral colours over beige/grey corners.
    const score = Math.pow(sat, 1.8) * Math.max(0.1, 1 - Math.abs(lit - 0.50));
    if (score > bestScore) { bestScore = score; best = [r, g, b]; }
  }
  return best ? polishArtColor(best[0], best[1], best[2]) : null;
}

const artColorCache = new Map();

function sampleImageColor(img) {
  const size = 32;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const buckets = new Array(24);
  let fallbackR = 0, fallbackG = 0, fallbackB = 0, fallbackN = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l < 0.14 || l > 0.88) continue;
    fallbackR += r; fallbackG += g; fallbackB += b; fallbackN++;
    // Ignore plain/neutral/off-white/muddy colours so obvious vibrant colours win.
    if (s < 0.28 || l < 0.16 || l > 0.84) continue;
    const idx = Math.min(23, Math.floor(h * 24));
    const w = Math.pow(s, 2.2) * Math.max(0.1, 1 - Math.abs(l - 0.52) * 1.1);
    if (!buckets[idx]) buckets[idx] = { w: 0, r: 0, g: 0, b: 0 };
    buckets[idx].w += w;
    buckets[idx].r += r * w;
    buckets[idx].g += g * w;
    buckets[idx].b += b * w;
  }
  let best = null;
  for (const bk of buckets) {
    if (bk && (!best || bk.w > best.w)) best = bk;
  }
  if (best && best.w > 0) return polishArtColor(best.r / best.w, best.g / best.w, best.b / best.w);
  if (fallbackN > 0) return polishArtColor(fallbackR / fallbackN, fallbackG / fallbackN, fallbackB / fallbackN);
  return null;
}

function loadImg(src, cors) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    if (cors) i.crossOrigin = 'anonymous';
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = src;
  });
}

// Sample a 32x32 copy of the album cover and pick its most representative
// vibrant hue (like Plexamp / Palette). Tries fetch->Blob first, then CORS
// Image, then plain Image (works in Tizen webview).
export async function extractArtColor(url, altUrl) {
  if (!url && !altUrl) return null;
  const cacheKey = url || altUrl;
  if (artColorCache.has(cacheKey)) return artColorCache.get(cacheKey);
  const candidates = [url, altUrl].filter(Boolean);
  let rgb = null;
  for (const u of candidates) {
    let blobUrl = '';
    try {
      const res = await fetch(u);
      if (res.ok) {
        const blob = await res.blob();
        blobUrl = URL.createObjectURL(blob);
        rgb = sampleImageColor(await loadImg(blobUrl, false));
      }
    } catch (e) { /* try fallbacks */ } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
    if (rgb) break;
    try { rgb = sampleImageColor(await loadImg(u, true)); } catch (e) {}
    if (rgb) break;
    try { rgb = sampleImageColor(await loadImg(u, false)); } catch (e) {}
    if (rgb) break;
  }
  if (rgb) artColorCache.set(cacheKey, rgb);
  return rgb;
}

// Turn Plex's stream loudness levels (dB or 0..1) into a sharp 0.04..1 array.
export function normalizeLevels(raw) {
  if (!Array.isArray(raw) || raw.length < 4) return null;
  const vals = raw.map(x => Number(x && x.v != null ? x.v : x)).filter(v => isFinite(v));
  if (vals.length < 4) return null;
  const min = Math.min.apply(null, vals);
  const max = Math.max.apply(null, vals);
  const isDb = min < 0;
  const lo = isDb ? Math.max(-50, min) : min;
  const hi = isDb ? Math.min(0, max) : max;
  const span = Math.max(0.001, hi - lo);
  return vals.map(v => {
    const t = Math.max(0, Math.min(1, (v - lo) / span));
    return 0.04 + 0.96 * Math.pow(t, 1.35);
  });
}

// Background music playback: backing out of MusicPlayerScreen while a track is
// playing parks the screen here so audio, queue, and timeline keep running.
let bgPlayer = null;
const bgListeners = new Set();

function notifyBg() {
  const state = bgPlayer ? bgPlayer.getState() : null;
  bgListeners.forEach(fn => { try { fn(state); } catch (e) {} });
}

export function getBackgroundMusic() {
  return bgPlayer ? bgPlayer.getState() : null;
}

export function onBackgroundMusic(fn) {
  bgListeners.add(fn);
  return () => bgListeners.delete(fn);
}

export function reopenMusicPlayer() {
  if (!bgPlayer) return false;
  const p = bgPlayer;
  bgPlayer = null;
  notifyBg();
  router.push(p);
  return true;
}

export function stopBackgroundMusic() {
  if (!bgPlayer) return;
  const p = bgPlayer;
  bgPlayer = null;
  p.forceDestroy();
  notifyBg();
}

onUserChange(stopBackgroundMusic);

export function MusicPlayerScreen(initial, { queue = [], history = [], radioRefill = null } = {}) {
  stopBackgroundMusic();
  stopTheme(true);
  let forceStop = false;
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
  const waveCanvas = h('canvas', 'mp-wave', bar);
  const knob = h('div', 'mp-bar-knob', bar);
  const durEl = h('span', 'mp-time', barWrap);
  const waveCache = new Map();
  let waveLevels = null;
  let waveColor = null;

  const controlsEl = h('div', 'mp-controls', info);
  const upNextEl = h('div', 'mp-upnext', info);

  const lyricsPane = h('div', 'mp-lyrics', layout);
  const lyricsTrack = h('div', 'mp-lyrics-track', lyricsPane);
  const lyricsStatus = h('div', 'mp-lyrics-status', lyricsPane);

  const audio = document.createElement('audio');
  audio.preload = 'auto';
  audio.autoplay = true;
  document.body.appendChild(audio);
  const blend = createBlend(audio);

  let tracks = history.concat([initial], queue);
  let index = history.length;
  let playing = false;
  let wantPlay = true;
  let repeat = 'off'; // 'off' | 'all' | 'one'
  let alive = true;
  let openGen = 0;
  let playSession = uuid();
  let triedTranscode = false;
  let transcodeOffset = 0; // seconds offset when a transcoded stream was restarted to seek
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

  // Background preloading of the next PRELOAD_COUNT tracks (metadata + artwork only;
  // never create a second <audio> element, which preempts Tizen's single hardware
  // audio pipeline and immediately pauses the playing track).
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
    if (waveLevels && pref('musicWaveform')) updateProgress();
    syncQueue();
  }

function themeAccentRgb() {
  const cs = getComputedStyle(document.documentElement);
  const rgb = cs.getPropertyValue('--accent-rgb').trim();
  if (rgb) return rgb;
  const hex = cs.getPropertyValue('--accent').trim().replace('#', '');
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return r + ',' + g + ',' + b;
  }
  return '230,179,51';
}

function artAccentMode() {
  const m = pref('musicArtAccent');
  if (m === true) return 'all';
  if (m === false) return 'off';
  return m || 'all';
}

  const artColorCache = new Map();

  function trackDetails(t) {
    if (!pref('musicTrackInfo') || !t) return '';
    const m = t.Media && t.Media[0];
    const p = m && m.Part && m.Part[0];
    const codec = String((m && m.audioCodec) || (p && p.container) || '').toUpperCase();
    const kbps = m && m.bitrate ? m.bitrate + ' kbps' : '';
    const yr = t.year || t.parentYear || '';
    return [codec, kbps, yr].filter(Boolean).join('  ·  ');
  }

  function setStatus(prefix) {
    const infoText = trackDetails(current());
    setText(statusEl, [prefix, infoText].filter(Boolean).join('  ·  '));
  }

  function applyArtColor(rgb) {
    waveColor = rgb;
    const mode = artAccentMode();
    const tintText = mode === 'all' || mode === 'text';
    if (tintText && rgb) {
      el.style.setProperty('--accent', 'rgb(' + rgb.join(',') + ')');
      el.style.setProperty('--accent-rgb', rgb.join(','));
    } else if (!tintText) {
      el.style.removeProperty('--accent');
      el.style.removeProperty('--accent-rgb');
    }
    if (waveLevels && pref('musicWaveform')) updateProgress();
  }

  function renderTrackInfo(t) {
    const srv = serverOf(t);
    setText(titleEl, t.title || '');
    fitText(titleEl, lyricsOpen ? 44 : 58, 30);
    setText(artistEl, t.originalTitle || t.grandparentTitle || '');
    setText(albumEl, t.parentTitle || '');
    const thumb = t.thumb || t.parentThumb || t.grandparentThumb;
    const artUrl = thumb ? srv.image(thumb, 600, 600) : '';
    const rawThumbUrl = thumb ? srv.url(thumb) : '';
    if (artUrl) artImg.src = artUrl;
    ambience.set(t.UltraBlurColors);
    const cachedRgb = thumb ? artColorCache.get(thumb) : null;
    const initialRgb = cachedRgb || artTint(t.UltraBlurColors);
    if (initialRgb) applyArtColor(initialRgb);
    else if (artAccentMode() === 'all' || artAccentMode() === 'text') {
      // Neutral light tint until album art colour is extracted so it never flashes the app accent.
      el.style.setProperty('--accent', 'rgb(220,220,220)');
      el.style.setProperty('--accent-rgb', '220,220,220');
    } else {
      applyArtColor(null);
    }
    if (artUrl && !cachedRgb) {
      const gen = openGen;
      extractArtColor(artUrl, rawThumbUrl).then(rgb => {
        if (rgb && thumb) artColorCache.set(thumb, rgb);
        if (!alive || gen !== openGen) return;
        if (rgb) applyArtColor(rgb);
      });
    }
    const next = tracks[index + 1];
    setText(upNextEl, next ? 'Up next:  ' + next.title + (next.grandparentTitle ? '  ·  ' + next.grandparentTitle : '') : '');
  }

  let extrasForGen = -1;
  let extrasTimer = 0;

  // Secondary per-track fetches (album colour, lyrics, waveform) run once the
  // audio stream has started (or after a short grace period) so they never
  // compete with audio.src for the browser's HTTP/1.1 connection pool.
  async function loadExtras(gen) {
    clearTimeout(extrasTimer);
    extrasTimer = 0;
    if (!alive || gen !== openGen || extrasForGen === gen) return;
    extrasForGen = gen;
    let t = current();
    if (!t) return;
    const srv = serverOf(t);
    const thumb = t.thumb || t.parentThumb || t.grandparentThumb;
    const artUrl = thumb ? srv.image(thumb, 600, 600) : '';
    const rawThumbUrl = thumb ? srv.url(thumb) : '';
    if (artUrl) {
      extractArtColor(artUrl, rawThumbUrl).then(rgb => {
        if (!alive || gen !== openGen) return;
        if (rgb) applyArtColor(rgb);
      });
    }
    if (!t.UltraBlurColors && t.parentRatingKey) {
      srv.metadata(t.parentRatingKey).then(album => {
        if (!alive || gen !== openGen || !album || !album.UltraBlurColors) return;
        ambience.set(album.UltraBlurColors);
        if (!waveColor) applyArtColor(artTint(album.UltraBlurColors));
      }, () => {});
    }
    // Fetch full track metadata once (shared by lyrics and waveform).
    let part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
    if ((!part || !part.Stream) && t.ratingKey) {
      try {
        const full = await srv.metadata(t.ratingKey);
        if (!alive || gen !== openGen) return;
        if (full) {
          tracks[index] = full;
          t = full;
          if (!waveColor && t.UltraBlurColors) applyArtColor(artTint(t.UltraBlurColors));
        }
      } catch (e) {}
    }
    fetchLyrics(t, gen);
    fetchWaveform(t, gen);
  }

  function durationSec() {
    if (audio.duration && isFinite(audio.duration)) return audio.duration;
    const t = current();
    return t && t.duration ? t.duration / 1000 : 0;
  }

  function drawWaveform(pct) {
    if (!waveLevels || !pref('musicWaveform')) return;
    const w = bar.clientWidth;
    const ht = bar.clientHeight;
    if (!w || !ht) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.round(w * dpr);
    const ch = Math.round(ht * dpr);
    if (waveCanvas.width !== cw || waveCanvas.height !== ch) {
      waveCanvas.width = cw;
      waveCanvas.height = ch;
    }
    const ctx = waveCanvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, ht);

    const n = waveLevels.length;
    const cy = ht / 2;
    const maxAmp = ht * 0.46;
    const mode = artAccentMode();
    const tintWave = mode === 'all' || mode === 'waveform';
    const rgb = (tintWave && waveColor) ? waveColor.join(',') : themeAccentRgb();
    const splitX = (pct / 100) * w;

    const trace = () => {
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * w;
        const y = cy - waveLevels[i] * maxAmp;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (let i = n - 1; i >= 0; i--) {
        const x = (i / (n - 1)) * w;
        const y = cy + waveLevels[i] * maxAmp;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    // Unplayed waveform
    trace();
    ctx.fillStyle = 'rgba(' + rgb + ', 0.24)';
    ctx.fill();

    // Played waveform clipped to current progress
    if (splitX > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, ht);
      ctx.clip();
      trace();
      ctx.fillStyle = 'rgba(' + rgb + ', 0.82)';
      ctx.fill();
      ctx.restore();
    }

    // Thin center baseline
    ctx.fillStyle = 'rgba(' + rgb + ', 0.32)';
    ctx.fillRect(0, cy - 0.75, w, 1.5);
    if (splitX > 0) {
      ctx.fillStyle = 'rgba(' + rgb + ', 0.65)';
      ctx.fillRect(0, cy - 0.75, splitX, 1.5);
    }

    // Crisp vertical playhead needle when scrubbing the waveform.
    if (zone === 'bar') {
      const px = Math.max(2, Math.min(w - 2, splitX));
      ctx.save();
      ctx.shadowColor = 'rgba(255, 255, 255, 0.55)';
      ctx.shadowBlur = 8;
      ctx.fillStyle = '#fff';
      ctx.fillRect(px - 1.5, 2, 3, ht - 4);
      ctx.restore();
    }
    ctx.restore();
  }

  async function loadWaveLevels(t) {
    if (!t || !t.ratingKey) return null;
    const key = String(t.ratingKey);
    if (waveCache.has(key)) return waveCache.get(key);
    const srv = serverOf(t);
    let part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
    if (!part || !part.Stream) {
      try {
        const full = await srv.metadata(t.ratingKey);
        if (!alive) return null;
        if (full) {
          const at = tracks.indexOf(t);
          if (at >= 0) tracks[at] = full;
          t = full;
          part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
        }
      } catch (e) { return null; }
    }
    const stream = part && (part.Stream || []).find(s => s.streamType === 2);
    if (!stream || !stream.id) { waveCache.set(key, null); return null; }
    try {
      let mc = await srv.get('/library/streams/' + stream.id + '/levels', { subsample: 128 }).catch(() => null);
      if (!mc || !mc.Level || !mc.Level.length) {
        mc = await srv.get('/library/streams/' + stream.id + '/levels').catch(() => null);
      }
      if (!alive) return null;
      const levels = normalizeLevels(mc && mc.Level);
      waveCache.set(key, levels);
      return levels;
    } catch (e) {
      waveCache.set(key, null);
      return null;
    }
  }

  async function prefetchWaveforms(gen) {
    if (!pref('musicWaveform')) return;
    for (let i = index + 1; i <= index + 3 && i < tracks.length; i++) {
      if (!alive || gen !== openGen) return;
      const next = tracks[i];
      if (!next || !next.ratingKey || waveCache.has(String(next.ratingKey))) continue;
      await loadWaveLevels(next);
    }
  }

  async function fetchWaveform(t, gen) {
    if (!pref('musicWaveform') || !t || !t.ratingKey) {
      waveLevels = null;
      toggleClass(bar, 'waveform', false);
      return;
    }
    const key = String(t.ratingKey);
    if (waveCache.has(key)) {
      const cached = waveCache.get(key);
      waveLevels = cached || null;
      toggleClass(bar, 'waveform', !!cached);
      if (cached) updateProgress();
      prefetchWaveforms(gen);
      return;
    }
    waveLevels = null;
    toggleClass(bar, 'waveform', false);
    const levels = await loadWaveLevels(t);
    if (!alive || gen !== openGen) return;
    if (levels) {
      if (!waveColor && tracks[index] && tracks[index].UltraBlurColors) {
        applyArtColor(artTint(tracks[index].UltraBlurColors));
      }
      waveLevels = levels;
      toggleClass(bar, 'waveform', true);
      updateProgress();
    }
    prefetchWaveforms(gen);
  }

  function currentSec() {
    return transcodeOffset + (audio.currentTime || 0);
  }

  function updateProgress(overrideSec) {
    const curSec = overrideSec != null ? overrideSec : (seekTarget != null ? seekTarget : currentSec());
    const durSec = durationSec();
    const curMs = Math.floor(curSec * 1000);
    const durMs = Math.floor(durSec * 1000);
    setText(timeEl, clock(curMs));
    setText(durEl, durMs ? clock(durMs) : '--:--');
    const pct = durSec > 0 ? Math.min(100, Math.max(0, (curSec / durSec) * 100)) : 0;
    fill.style.width = pct.toFixed(2) + '%';
    knob.style.left = pct.toFixed(2) + '%';
    if (waveLevels && pref('musicWaveform')) drawWaveform(pct);
  }

  function inSeekable(sec) {
    const r = audio.seekable;
    if (!r || !r.length) return false;
    for (let i = 0; i < r.length; i++) {
      if (sec >= r.start(i) - 0.5 && sec <= r.end(i) + 0.5) return true;
    }
    return false;
  }

  async function seekTranscode(target) {
    const t = current();
    const gen = openGen;
    if (!t || !alive) return;
    const srv = serverOf(t);
    if (!srv) return;
    const wasPaused = audio.paused;
    const off = Math.max(0, Math.floor(target));
    triedTranscode = true;
    transcodeOffset = off;
    playSession = 'jflix-m-' + Math.random().toString(36).slice(2, 10);
    const tUrl = srv.audioTranscodeUrl(t, { session: playSession, offset: off });
    updateProgress(off);
    await srv.transcodeDecision(tUrl).catch(() => {});
    if (!alive || gen !== openGen) return;
    audio.src = tUrl;
    audio.load();
    if (!wasPaused) {
      wantPlay = true;
      audio.play().catch(e => {
        if (!alive || gen !== openGen) return;
        warn('audio seek transcode failed', e && e.message);
      });
    }
    updateProgress(off);
    syncLyrics(true);
  }

  function seekTo(target) {
    blend.stop();
    const dur = durationSec();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, target) : target);
    const local = clamped - transcodeOffset;
    // Direct play with finite duration or a buffered seekable range seeks locally;
    // chunked/transcoded streams (duration Infinity, unbuffered target) restart with ?offset=.
    if (local >= 0 && ((!triedTranscode && isFinite(audio.duration) && audio.duration > 0) || inSeekable(local))) {
      try {
        audio.currentTime = isFinite(audio.duration) && audio.duration > 0 ? Math.min(audio.duration, local) : local;
        updateProgress(clamped);
        syncLyrics(true);
        return;
      } catch (e) {}
    }
    seekTranscode(clamped);
  }

  function commitSeek() {
    clearTimeout(seekTimer);
    seekTimer = 0;
    if (seekTarget == null) return;
    const target = seekTarget;
    seekTarget = null;
    seekTo(target);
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
    const from = seekTarget != null ? seekTarget : currentSec();
    seekTarget = Math.max(0, Math.min(Math.max(0, dur - 1), from + dir * SCRUB_STEP));
    updateProgress(seekTarget);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(commitSeek, SEEK_COMMIT_MS);
  }

  function reportTimeline(state, atSec = currentSec()) {
    const t = current();
    if (!t || !t.ratingKey) return;
    const srv = serverOf(t);
    const curMs = Math.floor(atSec * 1000);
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

  // Preload metadata and artwork for the next PRELOAD_COUNT tracks.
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
    upcomingIndices.forEach(async ti => {
      let t = tracks[ti];
      if (!t || !t.ratingKey) return;
      const srv = serverOf(t);
      const thumb = t.thumb || t.parentThumb || t.grandparentThumb;
      if (thumb) new Image().src = srv.image(thumb, 600, 600);
      let part = t.Media && t.Media[0] && t.Media[0].Part && t.Media[0].Part[0];
      if (!part || !part.key) {
        try {
          const full = await srv.metadata(t.ratingKey);
          if (!alive || gen !== openGen) return;
          if (full) tracks[ti] = full;
        } catch (e) {
          return;
        }
      }
    });
  }

  async function fallbackTranscode(gen) {
    const t = current();
    if (!alive || gen !== openGen || !t || triedTranscode) return;
    triedTranscode = true;
    wantPlay = true;
    clearLoadTimer();
    warn('music direct play failed after ' + Math.round(performance.now() - loadStartedAt) + 'ms, falling back to transcode');
    setStatus('Transcoding…');
    const srv = serverOf(t);
    const tUrl = srv.audioTranscodeUrl(t, { session: playSession });
    await srv.transcodeDecision(tUrl).catch(() => {});
    if (!alive || gen !== openGen) return;
    audio.src = tUrl;
    audio.load();
    audio.play().catch(e => {
      if (!alive || gen !== openGen) return;
      warn('audio transcode play failed', e.message);
    });
  }

  function armLoadTimer(gen, directUrl) {
    clearLoadTimer();
    loadTimer = setTimeout(() => {
      loadTimer = 0;
      if (!alive || gen !== openGen || playing) return;
      if (audio.readyState >= 2) {
        if (wantPlay && audio.paused) audio.play().catch(e => warn('audio resume failed', e.message));
        return;
      }
      const elapsed = Math.round(performance.now() - loadStartedAt);
      if (!triedTranscode) {
        warn('music direct play stalled at ' + elapsed + 'ms (net=' + audio.networkState + ' ready=' + audio.readyState + '), transcoding');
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
    const now = currentSec() + 0.15;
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
      else if (hasLyrics && pref('musicAutoLyrics')) toggleLyrics();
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
    try {
      let parsed = null;
      let failure = null;
      if (lyricStream) {
        parsed = await srv.text(lyricStream.key).then(raw => parseLyrics(raw, lyricStream)).catch(e => { failure = e; return null; });
        if (!alive || gen !== openGen) return;
      }
      // Plex has none, or lists some that turn out empty or won't load.
      let isSettled = !failure;
      if (!(parsed && parsed.lines.length) && pref('musicLrclib')) {
        const found = await lrclibLyrics(t);
        if (!alive || gen !== openGen) return;
        parsed = parseLyrics(found, null);
        isSettled = found != null;
      }
      if (failure && !(parsed && parsed.lines.length)) throw failure;
      if (isSettled) lyricsCache.set(key, parsed);
      hasLyrics = !!(parsed && parsed.lines.length);
      renderControls();
      if (lyricsOpen) renderLyricsData(parsed);
      else if (hasLyrics && pref('musicAutoLyrics')) toggleLyrics();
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

  // blended: the song before is still fading out (player/blend.js).
  async function loadTrack(i, blended = false) {
    if (!alive || i < 0 || i >= tracks.length) return;
    if (!blended) blend.stop();
    index = i;
    wantPlay = true;
    const gen = ++openGen;
    playSession = uuid();
    triedTranscode = false;
    transcodeOffset = 0;
    retriedDirect = false;
    playing = false;
    cancelSeek();
    hasLyrics = null;
    lyricsKey = '';
    lyricsData = null;
    clearLoadTimer();
    clearTimeout(extrasTimer);
    extrasTimer = 0;
    extrasForGen = -1;
    const cachedWave = pref('musicWaveform') && tracks[i] && tracks[i].ratingKey
      ? waveCache.get(String(tracks[i].ratingKey)) : null;
    waveLevels = cachedWave || null;
    toggleClass(bar, 'waveform', !!cachedWave);
    if (cachedWave) updateProgress(0);
    let t = current();
    renderTrackInfo(t);
    setText(statusEl, '');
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
      audio.load();
      armLoadTimer(gen, url);
      audio.play().catch(e => {
        if (!alive || gen !== openGen) return;
        warn('audio play failed', e.message);
      });
    }
    extrasTimer = setTimeout(() => loadExtras(gen), 600);
  }

  function togglePlay() {
    if (audio.paused) {
      wantPlay = true;
      blend.resume();
      audio.play().catch(e => warn('audio play failed', e.message));
    } else {
      wantPlay = false;
      blend.pause();
      audio.pause();
    }
  }

  let radioRefilling = false;
  async function topUpRadio() {
    if (!radioRefill || radioRefilling) return;
    radioRefilling = true;
    try {
      while (alive && tracks.length - index < 20) {
        const next = await radioRefill();
        if (!alive || !next) break;
        tracks.push(next);
        if (index + 1 === tracks.length - 1) {
          setText(upNextEl, 'Up next:  ' + next.title + (next.grandparentTitle ? '  ·  ' + next.grandparentTitle : ''));
        }
      }
    } catch (e) {
      warn('radio refill failed', e.message);
    } finally {
      radioRefilling = false;
    }
  }

  function nextTrack() {
    if (index + 1 < tracks.length) { loadTrack(index + 1); topUpRadio(); }
    else if (repeat === 'all' && tracks.length) loadTrack(0);
  }

  function prevTrack() {
    if (currentSec() > 3) { seekTo(0); return; }
    if (index > 0) loadTrack(index - 1);
    else if (repeat === 'all' && tracks.length) loadTrack(tracks.length - 1);
  }

  function cycleRepeat() {
    repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
    renderControls();
  }

  // The open queue: its playing row follows the music.
  let queueItems = null;
  let queueSig = '';
  function syncQueue() {
    const sig = index + ':' + playing;
    if (!queueItems || queueSig === sig) return;
    queueSig = sig;
    queueItems.forEach((it, i) => {
      if (!it.rowEl) return;
      const isNow = i === index;
      if (it.isNow !== isNow) { it.isNow = isNow; relabel(it, it.label, null, isNow ? icons.playingBars : icons.music); }
      toggleClass(it.rowEl, 'queue-playing', isNow);
      toggleClass(it.rowEl, 'queue-paused', isNow && !playing);
    });
  }

  function openQueue() {
    queueSig = '';
    queueItems = tracks.map((t, i) => ({
      icon: icons.music,
      label: (i + 1) + '.  ' + t.title,
      end: t.duration ? clock(t.duration) : '',
      className: 'queue-row',
      run: () => loadTrack(i),
    }));
    showMenu({
      title: 'Queue',
      subtitle: tracks.length + (tracks.length === 1 ? ' track' : ' tracks'),
      focus: index,
      items: queueItems,
      onClose: () => { queueItems = null; },
    });
    syncQueue();
  }

  // The song that follows by itself, or -1 (the last one, or repeating this one).
  function following() {
    if (repeat === 'one') return -1;
    if (index + 1 < tracks.length) return index + 1;
    return repeat === 'all' && tracks.length > 1 ? 0 : -1;
  }

  // The end of a song, played out or blended into the next.
  function trackDone(atSec) {
    const t = current();
    if (t && t.grandparentRatingKey) clearArtistListened(t.grandparentRatingKey);
    if (t && t.parentRatingKey) clearArtistListened(t.parentRatingKey);
    reportTimeline('stopped', atSec);
  }

  function tryBlend() {
    if (!pref('musicBlend') || !playing || seekTarget != null) return;
    const next = following();
    const t = current();
    if (next < 0 || !t) return;
    const seconds = pref('musicBlendTime');
    const isTime = blend.tick({ srv: serverOf(t), track: t, gen: openGen, now: currentSec(), length: durationSec(), seconds });
    if (!isTime) return;
    trackDone(durationSec()); // heard to the end, as far as Plex is concerned
    blend.fadeIn(seconds, (tracks[next].duration || 0) / 1000 || seconds * 3);
    loadTrack(next, true);
    topUpRadio();
  }

  audio.addEventListener('loadeddata', () => {
    if (alive && wantPlay && audio.paused) audio.play().catch(e => warn('audio loadeddata play failed', e.message));
  });
  audio.addEventListener('canplay', () => {
    if (!alive) return;
    clearLoadTimer();
    if (wantPlay && audio.paused) audio.play().catch(e => warn('audio canplay play failed', e.message));
    loadExtras(openGen);
  });
  audio.addEventListener('stalled', () => {
    if (alive) warn('music audio stalled (net=' + audio.networkState + ' ready=' + audio.readyState + ')');
  });
  audio.addEventListener('playing', () => {
    if (!alive) return;
    clearLoadTimer();
    if (!playing && loadStartedAt) log('music playing in ' + Math.round(performance.now() - loadStartedAt) + 'ms');
    playing = true;
    setStatus(triedTranscode ? 'Transcoding' : 'Direct Play');
    renderControls();
    reportTimeline('playing');
    loadExtras(openGen);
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
    tryBlend();
  });
  audio.addEventListener('ended', () => {
    if (!alive) return;
    trackDone();
    if (repeat === 'one') {
      seekTo(0);
      audio.play().catch(() => {});
      return;
    }
    if (index + 1 < tracks.length) { loadTrack(index + 1); topUpRadio(); }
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

  function teardown() {
    alive = false;
    clearLoadTimer();
    clearTimeout(extrasTimer);
    clearTimeout(seekTimer);
    clearTimeout(lyricsCloseTimer);
    clearInterval(timelineTimer);
    reportTimeline('stopped');
    blend.destroy();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (audio.parentNode) audio.parentNode.removeChild(audio);
    pageClock.stop();
  }

  function getState() {
    const t = tracks[index] || initial;
    return {
      title: (t && t.title) || '',
      artist: (t && (t.originalTitle || t.grandparentTitle)) || '',
      thumb: artImg.src || '',
      playing: !audio.paused,
    };
  }

  const screen = {
    el,
    name: 'musicplayer',
    getState,
    forceDestroy() { forceStop = true; teardown(); },
    onShow() { ambience.restore(); applyArtColor(waveColor); renderControls(); },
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
          case 'stop': forceStop = true; router.back(); return true;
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
        case 'ff': seekTo(currentSec() + SEEK_STEP); return true;
        case 'rw': seekTo(currentSec() - SEEK_STEP); return true;
        case 'stop': forceStop = true; router.back(); return true;
        case 'back':
          if (lyricsOpen) { toggleLyrics(); return true; }
          return false;
      }
      return false;
    },
    destroy() {
      if (!forceStop && alive && (!audio.paused || wantPlay)) {
        bgPlayer = screen;
        notifyBg();
        return;
      }
      if (bgPlayer === screen) { bgPlayer = null; notifyBg(); }
      teardown();
    },
  };
  audio.addEventListener('play', () => { if (bgPlayer === screen) notifyBg(); });
  audio.addEventListener('pause', () => { if (bgPlayer === screen) notifyBg(); });
  audio.addEventListener('loadedmetadata', () => { if (bgPlayer === screen) notifyBg(); });
  return screen;
}

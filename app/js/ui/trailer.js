// Settings → Home → Trailers on Home: once the
// focus has rested on a film or show for a couple of seconds, its trailer
// plays muted in place of the backdrop (Home and a library's Recommended),
// fading in once it's going and out a moment before its end. It stops for
// the player, the screensaver and when the screen goes behind another.
//
// The TV doesn't draw a <video> into the page: it punches a see-through hole
// where the element is and shows the picture on the video plane underneath.
// A mask, opacity or anything else that draws the element off-screen first
// fills the hole back in (the picture never shows). So the video lies plain
// under the backdrop, and the backdrop's picture fades away to show it
// (.trailer-on); the backdrop's soft left and bottom edges, a mask, can't
// soften it, so a small canvas over it paints the same fade in the
// ambience's colour at each point (paintEdges), plus a soft top for
// trailers with black bars in the picture.
import { h } from '../util/dom.js';
import { pref } from '../util/prefs.js';
import { session, onUserChange, serverOf } from '../session.js';
import { log, warn } from '../util/log.js';
import { ambienceAt } from './backdrop.js';
import { W, H } from '../util/screen.js';

const REST_MS = 1500;  // the focus rests this long before it starts
const LOOK_MS = 400;   // ...and this long before its trailer is looked up
const FADE_MS = 900;
const RUN_S = 0.6;
// Trailers often have black bars in the picture itself (a 2.39 film in a
// 16:9 file, or a narrower one with bars at its sides), which nothing tells
// apart from the picture: zoomed this much, either's bars fall outside the
// backdrop (the soft top and right take what's left).
const ZOOM = 1.3;
const AW = 1344, AH = 756;           // the backdrop's area (app.css .home-art)
const LOAD_X = 600, LOAD_Y = 40;     // its solid middle, where it loads hidden (.hero-trailer-clip.loading) // seconds it must have played, hidden, before it shows
let saverUp = false;
const all = new Set();
const found = new Map(); // title key → its trailer (null: none), looked up once
onUserChange(() => found.clear());

// The screensaver (ui/screensaver.js) stops every trailer while it's up.
export function screensaverRunning(on) {
  saverUp = on;
  if (on) all.forEach(t => t.stop());
}

export class Trailer {
  // art: the backdrop's element (the video goes just under it).
  constructor(art) {
    this.art = art;
    this.video = null;
    this.edges = null;
    this.timer = 0;
    this.fadeTimer = 0;
    this.token = 0;
    this.session = '';
    this.key = '';
    all.add(this);
  }

  // The focus is on item now (null: nothing, or not to play).
  want(item) {
    // The title's own server: a shared one's ratingKeys are its own.
    const server = item && serverOf(item);
    const rk = item && keyOf(item);
    const key = rk && (server && server !== session.server ? server.id + '/' : '') + rk;
    if (key && key === this.key) return; // the same title (or its show): keep it going
    this.stop();
    const trailerMode = pref('homeTrailers');
    if (!key || !trailerMode || trailerMode === 'off' || saverUp || document.hidden || midShow(item)) return;
    this.key = key;
    const token = this.token;
    const fail = e => warn('home trailer failed', e && e.message);
    const at = Date.now();
    // Looked up and loaded (hidden, paused) as soon as the focus settles;
    // played once it has rested.
    this.timer = setTimeout(() => {
      lookUp(key, rk, server).then(t => {
        if (token === this.token && t) return this.start(t, token, at + REST_MS);
      }).catch(fail);
    }, found.has(key) ? 0 : LOOK_MS);
  }

  async start(t, token, playAt) {
    const server = serverOf(t);
    this.server = server;
    const full = { title: t.parentTitle || t.title };
    const v = this.video || (this.video = h('video', 'hero-trailer'));
    const edges = this.edges || (this.edges = h('canvas', 'trailer-edges'));
    const parent = this.art.parentNode;
    if (!parent) return;
    let url = direct(t);
    if (!url) {
      // Converted to H.264 the TV's <video> plays (slower to start).
      const sessionId = 'trailer-' + Math.random().toString(36).slice(2, 10);
      url = server.transcodeUrl(t, { session: sessionId, maxBitrate: 8000, resolution: '1920x1080' });
      await server.transcodeDecision(url);
      if (token !== this.token) { server.stopTranscode(sessionId); return; }
      this.session = sessionId;
    }
    // While it plays hidden it lies only under the solid middle of the
    // picture: the picture's soft edges would show it through (.loading).
    const clip = this.clip || (this.clip = h('div', 'hero-trailer-clip'));
    clip.appendChild(v);
    clip.classList.add('loading');
    parent.insertBefore(clip, this.art);
    // The TV fits the whole picture into the element, with black bars; so
    // the element is made as big as filling the backdrop takes, at the
    // picture's own shape, and the clip crops what's over.
    const fit = () => {
      const aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
      const wide = aspect > AW / AH;
      const w = Math.round((wide ? AH * aspect : AW) * ZOOM);
      const hh = Math.round((wide ? AH : AW / aspect) * ZOOM);
      const loading = clip.classList.contains('loading');
      v.style.left = Math.round((AW - w) / 2 - (loading ? LOAD_X : 0)) + 'px';
      v.style.top = Math.round((AH - hh) / 2 - (loading ? LOAD_Y : 0)) + 'px';
      v.style.width = w + 'px';
      v.style.height = hh + 'px';
    };
    fit();
    v.onloadedmetadata = fit;
    v.muted = pref('homeTrailers') !== 'on';
    v.playsInline = true;
    // The TV says "playing" while the first frame still stands a second or
    // two; it plays hidden under the backdrop until its clock has really run
    // on a while, then the picture fades away to show it.
    let startedAt = -1;
    let shown = false;
    const show = () => {
      shown = true;
      log('home: trailer playing for ' + full.title);
      paintEdges(edges);
      if (this.art.parentNode) this.art.parentNode.insertBefore(edges, this.art);
      clip.classList.remove('loading');
      fit();
      this.art.classList.add('trailer-on');
    };
    v.onwaiting = () => { startedAt = -1; }; // stalled again before showing: count afresh
    // Out a moment before the end, then let go of it.
    v.ontimeupdate = () => {
      if (token !== this.token) return;
      if (!shown) {
        if (startedAt < 0) startedAt = v.currentTime;
        else if (v.currentTime - startedAt >= RUN_S && !v.paused) show();
        return;
      }
      if (v.duration > 0 && v.currentTime > v.duration - 1.5 && this.art.classList.contains('trailer-on')) this.fadeOut(token);
    };
    v.onerror = () => { if (token === this.token) { warn('home trailer didn\'t play', v.error && v.error.code); this.stop(); } };
    v.preload = 'auto';
    v.src = url;
    v.load();
    this.timer = setTimeout(() => {
      if (token !== this.token) return;
      const p = v.play();
      if (p && p.catch) p.catch(e => { if (token === this.token) { warn('home trailer play refused', e && e.message); this.stop(); } });
    }, Math.max(0, playAt - Date.now()));
  }

  fadeOut(token) {
    this.art.classList.remove('trailer-on');
    this.fadeTimer = setTimeout(() => { if (token === this.token) this.release(); }, FADE_MS + 100);
  }

  // Stops it and frees the decoder (the player needs it).
  stop() {
    this.token++;
    this.key = '';
    clearTimeout(this.timer);
    clearTimeout(this.fadeTimer);
    this.release();
  }

  release() {
    const v = this.video;
    this.art.classList.remove('trailer-on');
    if (this.edges && this.edges.parentNode) this.edges.parentNode.removeChild(this.edges);
    if (v) {
      v.onwaiting = v.ontimeupdate = v.onerror = v.onloadedmetadata = null;
      try { v.pause(); } catch (e) { /* not started */ }
      v.removeAttribute('src');
      try { v.load(); } catch (e) { /* nothing loaded */ }
      if (this.clip && this.clip.parentNode) this.clip.parentNode.removeChild(this.clip);
    }
    if (this.session) { (this.server || session.server).stopTranscode(this.session); this.session = ''; }
  }

  destroy() { this.stop(); all.delete(this); }
}

// The backdrop's fade, as its mask has it (transparent at the left and the
// bottom: app.css .home-art), painted the other way round in the ambience
// beneath: where the picture would let the background through, this covers
// the video with that background. And a soft top (what's left of black bars).
// At the right, the screen's edge, the picture goes to black instead, over a
// short steep curve: a fade into the background's colour showed as a pale band
// on trailers whose picture runs to the edge (the TV's video can't be read to
// tell those from ones with bars). One layer does both: covering the video at
// alpha A in colour C gives video·(1−A) + C·A, so for video·r·s + ambience·(1−s)
// (r the right's fade to black, s the others') A = 1 − r·s and C = ambience·(1−s)/A.
// Painted small; the TV stretches it smoothly.
const EW = 168, EH = 95;
function paintEdges(canvas) {
  canvas.width = EW;
  canvas.height = EH;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(EW, EH);
  const clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;
  for (let y = 0; y < EH; y++) {
    const fy = (y + 0.5) / EH;
    const bottom = clamp((1 - fy) / 0.45);
    const top = clamp(fy / 0.12);
    for (let x = 0; x < EW; x++) {
      const fx = (x + 0.5) / EW;
      const s = clamp(fx / 0.42) * bottom * top;
      const e = clamp((1 - fx) / 0.07);
      const r = e * e * (3 - 2 * e); // smoothstep: black at the edge, quickly clear
      const a = 1 - r * s;
      const k = a > 0 ? (1 - s) / a : 0;
      const c = ambienceAt((W - 1344 + fx * 1344) / W, fy * 756 / H).split(',');
      const i = (y * EW + x) * 4;
      img.data[i] = Math.round(c[0] * k); img.data[i + 1] = Math.round(c[1] * k); img.data[i + 2] = Math.round(c[2] * k);
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

// A title's trailer, from its extras (remembered).
async function lookUp(key, ratingKey, server) {
  if (found.has(key)) return found.get(key);
  const full = await server.metadata(ratingKey, { extras: true });
  const t = (full && full.Extras && (full.Extras.Metadata || []).find(m => m.subtype === 'trailer')) || null;
  if (t) t.parentTitle = full.title;
  else log('home: no trailer for ' + (full && full.title));
  found.set(key, t);
  return t;
}

// A trailer the TV plays straight from its file (MP4 with H.264, no server
// conversion to wait for), or '' when it must be converted.
function direct(t) {
  const m = (t.Media || [])[0];
  const part = m && (m.Part || [])[0];
  if (!part || !part.key) return '';
  if (!/^(mp4|mov|m4v)$/i.test(m.container || part.container || '') || !/^h264$/i.test(m.videoCodec || '')) return '';
  return /^https?:/.test(part.key) ? part.key : serverOf(t).url(part.key);
}

// The title whose trailer plays: a film, or an episode's or season's show.
// Hide spoilers on: no trailer for a show you're partway through (an
// episode or season of it, or the show once started): its trailer is often a
// later season's. A film, or a show not started or seen to the end, plays.
function midShow(item) {
  if (!pref('hideSpoilers')) return false;
  if (item.type === 'episode' || item.type === 'season') return true;
  return item.type === 'show' && item.viewedLeafCount > 0 && item.viewedLeafCount < item.leafCount;
}

function keyOf(item) {
  if (item.seerr || item.remote || item.missing) return ''; // not on the server (Requests row, Discover): Plex has no trailer to give
  if (item.type === 'movie' || item.type === 'show') return String(item.ratingKey);
  if (item.type === 'episode') return item.grandparentRatingKey ? String(item.grandparentRatingKey) : '';
  if (item.type === 'season') return item.parentRatingKey ? String(item.parentRatingKey) : '';
  return '';
}

// Going to the background stops it.
document.addEventListener('visibilitychange', () => { if (document.hidden) all.forEach(t => t.stop()); });

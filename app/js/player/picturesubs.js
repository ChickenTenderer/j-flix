// Picture subtitles: PGS (Blu-ray) and VobSub (DVD). Plex can only burn
// these into the picture, which re-encodes the whole video (and brings 4K
// down to 1080p). Instead the packets come straight from the file, a few KB
// at a time, and are drawn on a canvas over the video:
//  - inside an MKV, found through the file's index (mkvcues.js);
//  - an .idx/.sub pair beside the video, the .idx saying where each is.
// A PGS display set is a palette plus run-length coded bitmaps placed on the
// video's frame; a VobSub packet is one 4-colour bitmap (vobsub.js).
import { openTrack } from './mkvcues.js';
import { parseHeader, parseIdx, spuFromSub, parseSpu, decodeSpu } from './vobsub.js';
import { log, warn } from '../util/log.js';

const AHEAD_MS = 30000;   // fetch what shows in the next half minute
const AHEAD_MAX = 16;     // but no more packets than this
const PARALLEL = 2;
const KEEP = 400;         // parsed sets kept around the current one

const PCS = 0x16, WDS = 0x17, PDS = 0x14, ODS = 0x15, END = 0x80;
const EPOCH_START = 0x80, ACQUISITION = 0x40;

function u16(b, i) { return (b[i] << 8) | b[i + 1]; }

// One display set: its composition, and the palettes and objects it brings.
function parseSet(data) {
  const set = { comp: null, palettes: [], objects: [] };
  const pending = {}; // objects arriving in several pieces
  let i = 0;
  while (i + 3 <= data.length) {
    const type = data[i];
    const len = u16(data, i + 1);
    const d = data.subarray(i + 3, i + 3 + len);
    i += 3 + len;
    if (type === PCS) {
      const comp = { w: u16(d, 0), h: u16(d, 2), state: d[7], paletteOnly: d[8] === 0x80, palette: d[9], objects: [] };
      let p = 11;
      for (let n = 0; n < d[10]; n++) {
        const o = { id: u16(d, p), forced: !!(d[p + 3] & 0x40), x: u16(d, p + 4), y: u16(d, p + 6) };
        const cropped = d[p + 3] & 0x80;
        p += 8;
        if (cropped) { o.crop = { x: u16(d, p), y: u16(d, p + 2), w: u16(d, p + 4), h: u16(d, p + 6) }; p += 8; }
        comp.objects.push(o);
      }
      set.comp = comp;
    } else if (type === PDS) {
      // Colours as RGBA, from BT.709 YCbCr (BT.601 for SD frames, fixed below).
      const entries = [];
      for (let p = 2; p + 5 <= d.length; p += 5) entries.push([d[p], d[p + 1], d[p + 2], d[p + 3], d[p + 4]]);
      set.palettes.push({ id: d[0], entries });
    } else if (type === ODS) {
      const id = u16(d, 0);
      const seq = d[3];
      if (seq & 0x80) {
        pending[id] = { id, w: u16(d, 7), h: u16(d, 9), parts: [d.subarray(11)] };
      } else if (pending[id]) {
        pending[id].parts.push(d.subarray(4));
      }
      if ((seq & 0x40) && pending[id]) {
        set.objects.push(pending[id]);
        delete pending[id];
      }
    } else if (type === END) {
      break;
    }
    // WDS: windows only matter to a player that wipes them; we redraw whole.
  }
  return set;
}

function paletteRgba(entries, hd) {
  const rgba = new Uint32Array(256); // transparent by default
  const le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  entries.forEach(([idx, y, cr, cb, a]) => {
    const Y = y - 16, Cb = cb - 128, Cr = cr - 128;
    const k = 1.164 * Y;
    const r = hd ? k + 1.793 * Cr : k + 1.596 * Cr;
    const g = hd ? k - 0.213 * Cb - 0.533 * Cr : k - 0.392 * Cb - 0.813 * Cr;
    const b = hd ? k + 2.112 * Cb : k + 2.017 * Cb;
    const c = v => Math.max(0, Math.min(255, Math.round(v)));
    // Premultiplied isn't needed: ImageData is straight alpha.
    rgba[idx] = le ? ((a << 24) | (c(b) << 16) | (c(g) << 8) | c(r)) >>> 0 : ((c(r) << 24) | (c(g) << 16) | (c(b) << 8) | a) >>> 0;
  });
  return rgba;
}

// Run-length coded bitmap → ImageData in the palette's colours.
function decodeObject(ctx, obj, rgba) {
  const img = ctx.createImageData(obj.w, obj.h);
  const px = new Uint32Array(img.data.buffer);
  let total = 0;
  obj.parts.forEach(p => { total += p.length; });
  const rle = new Uint8Array(total);
  let off = 0;
  obj.parts.forEach(p => { rle.set(p, off); off += p.length; });
  let i = 0, x = 0, y = 0;
  const end = obj.w * obj.h;
  while (i < rle.length && y < obj.h) {
    let colour = rle[i++], run = 1;
    if (colour === 0) {
      const f = rle[i++];
      if (f === 0) { y++; x = 0; continue; } // end of line
      run = f & 0x40 ? ((f & 0x3f) << 8) | rle[i++] : f & 0x3f;
      colour = f & 0x80 ? rle[i++] : 0;
    }
    const at = y * obj.w + x;
    const n = Math.min(run, end - at, obj.w - x);
    if (n > 0) px.fill(rgba[colour], at, at + n);
    x += run;
  }
  return img;
}

// Sources: { kind: 'pgs' | 'vobsub', entries: [{ ms }], packet(n) →
// Promise<Uint8Array>, header (VobSub: frame size and palette) }.

// A track inside an MKV; readRange reads the video file.
export async function embeddedSource(readRange, streamIndex) {
  const t = await openTrack(readRange, streamIndex);
  if (t.codec === 'S_HDMV/PGS') return { kind: 'pgs', entries: t.entries, packet: t.packet };
  if (t.codec === 'S_VOBSUB') {
    const text = t.codecPrivate ? String.fromCharCode.apply(null, t.codecPrivate) : '';
    return { kind: 'vobsub', entries: t.entries, packet: t.packet, header: parseHeader(text) };
  }
  throw new Error('codec ' + t.codec);
}

// An .idx/.sub pair: idxText is the .idx, readSub reads the .sub's bytes.
export function sidecarSource(idxText, readSub, lang) {
  const idx = parseIdx(idxText, lang);
  return {
    kind: 'vobsub', entries: idx.entries, header: idx.header,
    packet: n => spuFromSub(readSub, idx.entries[n].pos, idx.stream),
    close: () => { if (readSub.abort) readSub.abort(); },
  };
}

// container: where the canvas goes (over the video). onFail(reason) when
// the track can't be read this way (then Plex has to burn it in).
export function PictureSubs(container, onFail) {
  const canvas = document.createElement('canvas');
  canvas.className = 'subs-picture';
  canvas.width = 1920;
  canvas.height = 1080;
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  let track = null;     // the source
  let forStream = null;
  let gen = 0;
  let sets = new Map(); // entry index → parsed packet (null while loading)
  let shown = '';       // what's drawn now ('' nothing yet)
  let drawn = null;     // rect last drawn, to clear
  let lastAt = 0;

  function clear() {
    if (drawn) ctx.clearRect(drawn.x, drawn.y, drawn.w, drawn.h);
    drawn = null;
  }
  // Lines in the lower half move up with the player's controls (CSS), as text
  // subtitles do; ones the disc puts at the top stay.
  let low = false;
  function setLow(on) {
    if (on === low) return;
    low = on;
    canvas.classList.toggle('low', on);
  }
  function size(w, h) {
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    drawn = null;
  }
  // A DVD's frame (720×480 or 720×576) is stretched to its display shape,
  // centred on the screen; PGS frames are the video's own pixels.
  function shape(aspect) {
    const st = canvas.style;
    st.objectFit = aspect ? 'fill' : '';
    if (!aspect) { st.width = st.height = st.left = st.top = ''; return; }
    if (aspect >= 16 / 9) {
      st.width = '';
      st.left = '';
      st.height = 'calc(var(--W) / ' + aspect.toFixed(4) + ')';
      st.top = 'calc((var(--H) - var(--W) / ' + aspect.toFixed(4) + ') / 2)';
    } else {
      st.height = '';
      st.top = '';
      st.width = 'calc(var(--H) * ' + aspect.toFixed(4) + ')';
      st.left = 'calc((var(--W) - var(--H) * ' + aspect.toFixed(4) + ') / 2)';
    }
  }

  function stop() {
    gen++;
    if (track && track.close) track.close();
    track = null;
    failures = new Map();
    forStream = null;
    sets = new Map();
    shown = '';
    clear();
  }

  // stream: Plex's subtitle stream; open() → Promise<source>; aspect: the
  // video's display shape (for DVD frames).
  async function load(stream, open, aspect) {
    if (forStream === stream) return;
    stop();
    forStream = stream;
    const g = gen;
    const t0 = Date.now();
    try {
      const t = await open();
      if (g !== gen) return;
      track = t;
      if (t.kind === 'vobsub') {
        size(t.header.w, t.header.h);
        // A DVD frame (720 wide) is the whole disc picture, 16:9 or 4:3, even
        // when the rip crops the black bars; other sizes are taken as given.
        shape(t.header.w === 720 ? ((aspect || 16 / 9) >= 1.55 ? 16 / 9 : 4 / 3) : t.header.w / t.header.h);
      } else shape(0);
      log('picture subtitles (' + t.kind + '): ' + t.entries.length + ' packets indexed in ' + (Date.now() - t0) + 'ms', stream.displayTitle);
      show(lastAt);
    } catch (e) {
      if (g !== gen) return;
      warn('picture subtitles unavailable', e.message);
      stop();
      if (onFail) onFail(e.message);
    }
  }

  // The last entry starting at or before ms.
  function indexAt(ms) {
    const e = track.entries;
    let lo = 0, hi = e.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (e[mid].ms <= ms) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best;
  }

  // A packet that failed waits before it's tried again, and after three
  // tries isn't.
  let failures = new Map(); // entry index → { count, at }
  let inFlight = 0;
  function fetchSet(n) {
    if (sets.has(n) || n < 0 || n >= track.entries.length) return;
    const f = failures.get(n);
    if (f && (f.count >= 3 || Date.now() - f.at < 5000)) return;
    const g = gen;
    const t = track;
    sets.set(n, null); // loading
    inFlight++;
    t.packet(n).then(data => {
      if (g !== gen) return;
      sets.set(n, t.kind === 'pgs' ? parseSet(data) : { spu: data, r: parseSpu(data) });
    }).catch(e => {
      if (g !== gen) return;
      sets.delete(n);
      const before = failures.get(n);
      failures.set(n, { count: before ? before.count + 1 : 1, at: Date.now() });
      warn('picture subtitle packet failed', n, e.message);
    }).then(() => {
      inFlight--;
      if (g === gen) { pump(); show(lastAt, true); }
    });
  }

  // What should be loaded: the packet showing (for PGS back to where its
  // epoch starts, as later sets may reuse its palettes and objects), then ahead.
  function wanted(idx) {
    const list = [];
    if (idx >= 0) {
      for (let k = idx; k >= 0 && k > idx - 8; k--) {
        list.push(k);
        const s = sets.get(k);
        if (track.kind !== 'pgs' || (s && s.comp && (s.comp.state & (EPOCH_START | ACQUISITION)))) break;
      }
    }
    const e = track.entries;
    const now = idx >= 0 ? e[idx].ms : 0;
    for (let k = idx + 1; k < e.length && k <= idx + AHEAD_MAX && e[k].ms <= now + AHEAD_MS; k++) list.push(k);
    if (idx + 1 < e.length && list.indexOf(idx + 1) < 0) list.push(idx + 1);
    return list;
  }

  function pump() {
    if (!track) return;
    const idx = indexAt(lastAt);
    for (const n of wanted(idx)) {
      if (inFlight >= PARALLEL) break;
      fetchSet(n);
    }
    // Forget packets far from here.
    if (sets.size > KEEP) sets.forEach((v, k) => { if (Math.abs(k - idx) > KEEP / 2 && v) sets.delete(k); });
  }

  // PGS: palettes and objects as of set idx, from its epoch's start onwards.
  function stateAt(idx) {
    let from = idx;
    for (; from >= 0; from--) {
      const s = sets.get(from);
      if (!s) return null; // not loaded yet
      if (!s.comp || (s.comp.state & (EPOCH_START | ACQUISITION)) || from === 0) break;
      if (idx - from > 8) return null;
    }
    if (from < 0) return null;
    const palettes = {}, objects = {};
    for (let k = from; k <= idx; k++) {
      const s = sets.get(k);
      if (s.comp && (s.comp.state & EPOCH_START)) { for (const p in palettes) delete palettes[p]; for (const o in objects) delete objects[o]; }
      s.palettes.forEach(p => { palettes[p.id] = p; });
      s.objects.forEach(o => { objects[o.id] = o; });
    }
    return { palettes, objects };
  }

  function drawPgs(idx, set) {
    const comp = set.comp;
    if (!comp || !comp.objects.length) { clear(); return true; }
    const state = stateAt(idx);
    if (!state) return false;
    const pal = state.palettes[comp.palette];
    if (!pal) { clear(); return true; }
    size(comp.w, comp.h);
    clear();
    const rgba = paletteRgba(pal.entries, comp.h >= 720);
    let box = null;
    comp.objects.forEach(o => {
      const obj = state.objects[o.id];
      if (!obj || !obj.w || !obj.h) return;
      const img = decodeObject(ctx, obj, rgba);
      const c = o.crop || { x: 0, y: 0, w: obj.w, h: obj.h };
      ctx.putImageData(img, o.x - c.x, o.y - c.y, c.x, c.y, c.w, c.h);
      const r = { x: o.x, y: o.y, w: c.w, h: c.h };
      box = box ? {
        x: Math.min(box.x, r.x), y: Math.min(box.y, r.y),
        w: Math.max(box.x + box.w, r.x + r.w) - Math.min(box.x, r.x),
        h: Math.max(box.y + box.h, r.y + r.h) - Math.min(box.y, r.y),
      } : r;
    });
    drawn = box;
    if (box) setLow(box.y + box.h / 2 > comp.h / 2);
    return true;
  }

  function drawVobsub(set) {
    clear();
    const r = set.r;
    const img = decodeSpu(ctx, set.spu, r, track.header.palette);
    if (!img) return;
    ctx.putImageData(img, r.x, r.y);
    drawn = { x: r.x, y: r.y, w: r.w, h: r.h };
    setLow(r.y + r.h / 2 > track.header.h / 2);
  }

  // Draw what shows at ms (the file's own time).
  function show(ms, force) {
    lastAt = ms;
    if (!track) return;
    const idx = indexAt(ms);
    const key0 = String(idx);
    if (shown.split(':')[0] !== key0 || force) pump();
    if (idx < 0) { if (shown !== key0) { clear(); shown = key0; } return; }
    const set = sets.get(idx);
    if (!set) return; // keep what's up until it's loaded
    if (track.kind === 'pgs') {
      if (shown === key0) return;
      if (drawPgs(idx, set)) shown = key0;
      return;
    }
    // VobSub: each packet says when it starts and stops (else: until the next).
    const e = track.entries;
    const start = e[idx].ms + set.r.start;
    const end = set.r.stop != null && set.r.stop > set.r.start ? e[idx].ms + set.r.stop
      : idx + 1 < e.length ? e[idx + 1].ms : start + 5000;
    const key = key0 + ':' + (ms >= start && ms < end ? 'on' : 'off');
    if (key === shown) return;
    shown = key;
    if (key.slice(-2) === 'on') drawVobsub(set); else clear();
  }

  function destroy() {
    stop();
    canvas.remove();
  }

  return { load, show, stop, destroy, get stream() { return forStream; } };
}

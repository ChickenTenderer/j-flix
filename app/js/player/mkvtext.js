// Text subtitles inside an MKV (SRT and ASS), read from the file packet by
// packet as picture subtitles are (picturesubs.js), so the TV's own text layer
// and Plex's conversion stay out of them. The cues are drawn by the player's
// caption layer on the file's own clock; packets are fetched a little ahead of
// the playhead, a few at a time.
import { openTrack } from './mkvcues.js';
import { AssReader, CueTrack, srtCue } from './subtitles.js';
import { log, warn } from '../util/log.js';

const AHEAD_MS = 30000;   // read the cues this far ahead of the playhead
const BEHIND_MS = 10000;  // and those that started this long ago, which may still show
const PARALLEL = 2;
const NO_DURATION_MS = 6000; // a cue with no BlockDuration stays this long at most

const KINDS = { 'S_TEXT/UTF8': 'srt', 'S_TEXT/ASS': 'ass', 'S_TEXT/SSA': 'ass' };

// h:mm:ss.mmm, the time form of an ASS Dialogue line.
function assTime(ms) {
  const t = Math.max(0, Math.round(ms));
  const s = Math.floor(t / 1000);
  const p = (n, w) => String(n).padStart(w, '0');
  return Math.floor(s / 3600) + ':' + p(Math.floor(s / 60) % 60, 2) + ':' + p(s % 60, 2) + '.' + p(t % 1000, 3);
}

// One packet as a cue, or null when it has no text. An SRT packet is its
// text. An ASS packet is ReadOrder, Layer, Style, Name, MarginL, MarginR,
// MarginV, Effect, then the text (which may hold commas): its times are the
// block's, and it is read as the Dialogue line the track's header describes.
function cueOf(kind, data, start, end, reader) {
  const raw = new TextDecoder('utf-8').decode(data);
  if (kind === 'srt') {
    const cue = srtCue(start, end, raw, '');
    return cue.text ? cue : null;
  }
  const f = raw.split(',');
  if (f.length < 9) return null;
  const line = 'Dialogue: ' + [f[1], assTime(start), assTime(end), f[2], f[3], f[4], f[5], f[6], f[7]].join(',') + ',' + f.slice(8).join(',');
  return reader.line(line);
}

// streamIndex: the track's place among the file's tracks (Plex's stream index).
// Resolves to { entries, cue(n) → Promise<cue or null> }, or throws when the
// file can't be read that way (no index for the track, another codec).
export async function openTextTrack(readRange, streamIndex) {
  const t = await openTrack(readRange, streamIndex);
  const kind = KINDS[t.codec];
  if (!kind) throw new Error('codec ' + t.codec);
  // ASS packets lean on the track's header for its styles and field order.
  const reader = new AssReader();
  if (kind === 'ass' && t.codecPrivate) {
    new TextDecoder('utf-8').decode(t.codecPrivate).split(/\r?\n/).forEach(l => reader.line(l));
  }
  const entries = t.entries;
  return {
    entries,
    async cue(n) {
      const b = await t.block(n);
      const start = entries[n].ms;
      const next = n + 1 < entries.length ? entries[n + 1].ms : Infinity;
      const end = b.duration > 0 ? start + b.duration : Math.min(next, start + NO_DURATION_MS);
      return cueOf(kind, b.data, start, end, reader);
    },
  };
}

// The player's loader for one text subtitle: load(stream, open) once per
// subtitle (open resolves to openTextTrack's result), then show(ms) on each
// tick. show reads the packets around ms into a CueTrack and hands draw() the
// cues showing at ms. A packet that fails is logged and not tried again.
export function TextSubs(draw, onFail) {
  let track = null;        // from openTextTrack
  let forStream = null;
  let gen = 0;
  let cues = null;         // CueTrack of the cues read so far
  let state = new Map();   // packet index → 'loading' | 'done' | 'failed'
  let inFlight = 0;
  let lastAt = 0;

  function stop() {
    gen++;
    track = null;
    forStream = null;
    cues = null;
    state = new Map();
    inFlight = 0;
  }

  // The last packet starting at or before ms, or -1.
  function indexAt(e, ms) {
    let lo = 0, hi = e.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (e[mid].ms <= ms) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best;
  }

  function readPacket(n) {
    state.set(n, 'loading');
    inFlight++;
    const g = gen;
    const t = track;
    const c = cues;
    t.cue(n).then(cue => {
      if (g !== gen) return;
      state.set(n, 'done');
      if (cue) c.add(cue);
    }).catch(e => {
      if (g !== gen) return;
      state.set(n, 'failed');
      warn('text subtitle packet failed', n, e.message);
    }).then(() => {
      inFlight--;
      if (g === gen) show(lastAt);
    });
  }

  function pump(ms) {
    const e = track.entries;
    for (let k = Math.max(0, indexAt(e, ms - BEHIND_MS)); k < e.length && e[k].ms <= ms + AHEAD_MS; k++) {
      if (state.has(k)) continue;
      if (inFlight >= PARALLEL) break;
      readPacket(k);
    }
  }

  function show(ms) {
    lastAt = ms;
    if (!track) return;
    pump(ms);
    draw(cues.showing(ms));
  }

  async function load(stream, open) {
    if (forStream === stream) return;
    stop();
    forStream = stream;
    const g = gen;
    try {
      const t = await open();
      if (g !== gen) return;
      track = t;
      cues = new CueTrack([]);
      log('text subtitles read from the file: ' + t.entries.length + ' packets', stream.displayTitle);
      show(lastAt);
    } catch (e) {
      if (g !== gen) return;
      warn('text subtitles unavailable', e.message);
      stop();
      if (onFail) onFail(e.message);
    }
  }

  return { load, show, stop };
}

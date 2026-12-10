// One track of an MKV file, read over HTTP ranges without downloading the
// file: its entry in Tracks, and from the file's index (Cues) where each of
// its packets is. mkvmerge indexes every subtitle packet, so a subtitle track
// can be fetched packet by packet while the TV plays the file itself.
// readRange(start, end) → Promise<Uint8Array> (end exclusive).
import { inflate } from './inflate.js';

const ID = {
  SEGMENT: 0x18538067, SEEKHEAD: 0x114D9B74, SEEK: 0x4DBB, SEEK_ID: 0x53AB, SEEK_POS: 0x53AC,
  INFO: 0x1549A966, TIMESCALE: 0x2AD7B1, TRACKS: 0x1654AE6B, TRACK: 0xAE, TRACK_NUMBER: 0xD7,
  TRACK_TYPE: 0x83, CODEC: 0x86, CODEC_PRIVATE: 0x63A2, ENCODINGS: 0x6D80, ENCODING: 0x6240, COMPRESSION: 0x5034,
  COMP_ALGO: 0x4254, COMP_SETTINGS: 0x4255, CUES: 0x1C53BB6B, CUE_POINT: 0xBB, CUE_TIME: 0xB3,
  CUE_POSITIONS: 0xB7, CUE_TRACK: 0xF7, CUE_CLUSTER: 0xF1, CUE_RELATIVE: 0xF0, CLUSTER: 0x1F43B675,
  SIMPLE_BLOCK: 0xA3, BLOCK_GROUP: 0xA0, BLOCK: 0xA1, BLOCK_DURATION: 0x9B,
};

// A variable-size integer at b[i]: { value, length }. ids keep their marker bit.
function vint(b, i, keepMarker) {
  const first = b[i];
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8) throw new Error('mkv: bad number');
  let value = keepMarker ? first : first & ((0x80 >> (length - 1)) - 1);
  let allOnes = value === (0x80 >> (length - 1)) - 1;
  for (let k = 1; k < length; k++) {
    value = value * 256 + b[i + k];
    if (b[i + k] !== 0xff) allOnes = false;
  }
  return { value, length, unknown: !keepMarker && allOnes };
}

// The elements between start and end: [{ id, start, at (data start), size }].
function children(b, start, end) {
  const list = [];
  let i = start;
  while (i < end - 1) {
    const start = i;
    const id = vint(b, i, true);
    i += id.length;
    if (i >= end) break;
    const size = vint(b, i);
    i += size.length;
    const s = size.unknown ? end - i : size.value;
    list.push({ id: id.value, start, at: i, size: s });
    i += s;
  }
  return list;
}

function uint(b, at, size) {
  let v = 0;
  for (let k = 0; k < size; k++) v = v * 256 + b[at + k];
  return v;
}

function child(b, el, id) {
  return children(b, el.at, el.at + el.size).find(c => c.id === id);
}

// Reads the element (id and size, then its data) at pos; null if it isn't `id`.
async function readElement(readRange, pos, id) {
  const head = await readRange(pos, pos + 12);
  const eid = vint(head, 0, true);
  if (eid.value !== id) return null;
  const size = vint(head, eid.length);
  const at = eid.length + size.length;
  const data = await readRange(pos + at, pos + at + size.value);
  return data;
}

// streamIndex: the track's place among the file's tracks (Plex's stream
// `index`). Resolves to { codec, codecPrivate, encoding, entries: [{ ms, cluster, rel }],
// packet(i) → Promise<Uint8Array> } or throws when the file can't be read so.
export async function openTrack(readRange, streamIndex) {
  const head = await readRange(0, 65536);
  const ebml = vint(head, 0, true);
  const ebmlSize = vint(head, ebml.length);
  let i = ebml.length + ebmlSize.length + ebmlSize.value;
  const seg = vint(head, i, true);
  if (seg.value !== ID.SEGMENT) throw new Error('mkv: no segment');
  i += seg.length;
  i += vint(head, i).length;
  const segStart = i;

  // Where the top-level elements are: from the SeekHead (and one it points
  // to), else from the elements at the start of the segment.
  const where = {};
  const top = children(head, segStart, head.length);
  async function readSeekHead(b, el) {
    for (const s of children(b, el.at, el.at + el.size)) {
      if (s.id !== ID.SEEK) continue;
      const sid = child(b, s, ID.SEEK_ID), spos = child(b, s, ID.SEEK_POS);
      if (!sid || !spos) continue;
      const id = uint(b, sid.at, sid.size), pos = segStart + uint(b, spos.at, spos.size);
      if (where[id] == null) where[id] = pos;
    }
  }
  for (const el of top) {
    if (el.id === ID.CLUSTER) break;
    if (el.at + el.size > head.length) { if (where[el.id] == null) where[el.id] = el.start; continue; }
    if (el.id === ID.SEEKHEAD) await readSeekHead(head, el);
    else if (where[el.id] == null) where[el.id] = el; // already in hand
  }
  if (where[ID.SEEKHEAD] != null && typeof where[ID.SEEKHEAD] === 'number' && where[ID.CUES] == null) {
    const more = await readElement(readRange, where[ID.SEEKHEAD], ID.SEEKHEAD);
    if (more) await readSeekHead(more, { at: 0, size: more.length });
  }
  const load = async id => {
    const w = where[id];
    if (w == null) return null;
    if (typeof w === 'object') return head.subarray(w.at, w.at + w.size);
    return readElement(readRange, w, id);
  };

  const info = await load(ID.INFO);
  let scale = 1000000; // ns per timestamp unit
  if (info) {
    const ts = children(info, 0, info.length).find(c => c.id === ID.TIMESCALE);
    if (ts) scale = uint(info, ts.at, ts.size);
  }

  const tracks = await load(ID.TRACKS);
  if (!tracks) throw new Error('mkv: no tracks');
  const entry = children(tracks, 0, tracks.length).filter(c => c.id === ID.TRACK)[streamIndex];
  if (!entry) throw new Error('mkv: no track ' + streamIndex);
  const field = (el, id) => child(tracks, el, id);
  const num = field(entry, ID.TRACK_NUMBER);
  const number = uint(tracks, num.at, num.size);
  const codecEl = field(entry, ID.CODEC);
  const codec = codecEl ? String.fromCharCode.apply(null, tracks.subarray(codecEl.at, codecEl.at + codecEl.size)) : '';
  const privEl = field(entry, ID.CODEC_PRIVATE);
  const codecPrivate = privEl ? tracks.slice(privEl.at, privEl.at + privEl.size) : null;
  // Compression: zlib (algo 0, the default) or header stripping (algo 3).
  let encoding = null;
  const encs = field(entry, ID.ENCODINGS);
  if (encs) {
    const enc = child(tracks, encs, ID.ENCODING);
    const comp = enc && child(tracks, enc, ID.COMPRESSION);
    if (comp) {
      const algo = child(tracks, comp, ID.COMP_ALGO);
      const settings = child(tracks, comp, ID.COMP_SETTINGS);
      encoding = {
        algo: algo ? uint(tracks, algo.at, algo.size) : 0,
        prefix: settings ? tracks.slice(settings.at, settings.at + settings.size) : null,
      };
    }
  }

  const cues = await load(ID.CUES);
  if (!cues) throw new Error('mkv: no index');
  const entries = [];
  for (const cp of children(cues, 0, cues.length)) {
    if (cp.id !== ID.CUE_POINT) continue;
    let time = null;
    for (const c of children(cues, cp.at, cp.at + cp.size)) {
      if (c.id === ID.CUE_TIME) time = uint(cues, c.at, c.size);
      else if (c.id === ID.CUE_POSITIONS && time != null) {
        let track = 0, cluster = null, rel = null;
        for (const f of children(cues, c.at, c.at + c.size)) {
          if (f.id === ID.CUE_TRACK) track = uint(cues, f.at, f.size);
          else if (f.id === ID.CUE_CLUSTER) cluster = uint(cues, f.at, f.size);
          else if (f.id === ID.CUE_RELATIVE) rel = uint(cues, f.at, f.size);
        }
        if (track === number && cluster != null && rel != null) entries.push({ ms: time * scale / 1e6, cluster: segStart + cluster, rel });
      }
    }
  }
  if (!entries.length) throw new Error('mkv: track not in the index');
  entries.sort((a, b) => a.ms - b.ms);

  // Where each cluster's data starts (its id and size come first).
  const clusterData = new Map();
  async function dataStart(pos) {
    if (clusterData.has(pos)) return clusterData.get(pos);
    const b = await readRange(pos, pos + 12);
    const id = vint(b, 0, true);
    if (id.value !== ID.CLUSTER) throw new Error('mkv: no cluster at ' + pos);
    const at = pos + id.length + vint(b, id.length).length;
    clusterData.set(pos, at);
    return at;
  }

  // The packet's data, decompressed as the track says.
  function decode(data) {
    if (!encoding) return data;
    if (encoding.algo === 0) return inflate(data);
    if (encoding.algo === 3 && encoding.prefix) {
      const whole = new Uint8Array(encoding.prefix.length + data.length);
      whole.set(encoding.prefix);
      whole.set(data, encoding.prefix.length);
      return whole;
    }
    throw new Error('mkv: compression ' + encoding.algo + ' not supported');
  }

  // A packet's data and how long it shows in ms (its BlockDuration; 0 when
  // the file doesn't give one).
  async function block(n) {
    const e = entries[n];
    const pos = (await dataStart(e.cluster)) + e.rel;
    let b = await readRange(pos, pos + 4096);
    const id = vint(b, 0, true);
    const size = vint(b, id.length);
    const at = id.length + size.length;
    if (at + size.value > b.length) {
      const rest = await readRange(pos + b.length, pos + at + size.value);
      const all = new Uint8Array(at + size.value);
      all.set(b);
      all.set(rest, b.length);
      b = all;
    }
    let blk = b.subarray(at, at + size.value);
    let duration = 0;
    if (id.value === ID.BLOCK_GROUP) {
      const parts = children(blk, 0, blk.length);
      const inner = parts.find(c => c.id === ID.BLOCK);
      if (!inner) throw new Error('mkv: empty block group');
      const dur = parts.find(c => c.id === ID.BLOCK_DURATION);
      if (dur) duration = uint(blk, dur.at, dur.size) * scale / 1e6;
      blk = blk.subarray(inner.at, inner.at + inner.size);
    } else if (id.value !== ID.SIMPLE_BLOCK) throw new Error('mkv: no block at ' + pos);
    const tn = vint(blk, 0);
    const data = blk.subarray(tn.length + 3); // track, 16-bit time, flags (subtitles aren't laced)
    return { data: decode(data), duration };
  }

  async function packet(n) {
    return (await block(n)).data;
  }

  return { codec, codecPrivate, encoding, entries, packet, block };
}

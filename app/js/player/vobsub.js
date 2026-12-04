// DVD subtitles (VobSub): an .idx/.sub pair beside the video, or a track
// inside an MKV. The .idx (or the MKV track's private data) gives the frame
// size and a 16-colour palette, and for a pair, each subtitle's time and
// where its packet starts in the .sub. A packet (SPU) is a 2-bit run-length
// coded picture in two interlaced fields, plus commands: when to show and
// hide it, which 4 palette colours and alphas it uses, and where it goes.

// The header text of an .idx or MKV CodecPrivate: { w, h, palette: [[r,g,b]] }.
export function parseHeader(text) {
  const size = /size:\s*(\d+)x(\d+)/.exec(text);
  const pal = /palette:\s*([0-9a-fA-F,\s]+)/.exec(text);
  const palette = pal ? pal[1].split(',').map(s => s.trim()).filter(Boolean).map(hex => {
    const v = parseInt(hex, 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }) : [];
  while (palette.length < 16) palette.push([255, 255, 255]);
  return { w: size ? Number(size[1]) : 720, h: size ? Number(size[2]) : 480, palette };
}

// An .idx: the language block matching lang (two-letter, e.g. 'en'),
// else the first. → { header, stream: substream index, entries: [{ ms, pos }] }
export function parseIdx(text, lang) {
  const header = parseHeader(text);
  const blocks = [];
  let cur = null;
  let delay = 0;
  text.split(/\r?\n/).forEach(line => {
    const id = /^id:\s*([^,\s]*)\s*,\s*index:\s*(\d+)/.exec(line);
    if (id) { cur = { lang: id[1], stream: Number(id[2]), entries: [] }; blocks.push(cur); delay = 0; return; }
    const d = /^delay:\s*([+-]?)(\d+):(\d+):(\d+):(\d+)/.exec(line);
    if (d && cur) { delay += (d[1] === '-' ? -1 : 1) * (((+d[2] * 60 + +d[3]) * 60 + +d[4]) * 1000 + +d[5]); return; }
    const t = /^timestamp:\s*(\d+):(\d+):(\d+):(\d+),\s*filepos:\s*([0-9a-fA-F]+)/.exec(line);
    if (t && cur) cur.entries.push({ ms: ((+t[1] * 60 + +t[2]) * 60 + +t[3]) * 1000 + +t[4] + delay, pos: parseInt(t[5], 16) });
  });
  const withEntries = blocks.filter(b => b.entries.length);
  const block = withEntries.find(b => lang && b.lang === lang) || withEntries[0];
  if (!block) throw new Error('idx: no subtitles');
  block.entries.sort((a, b) => a.ms - b.ms);
  return { header, stream: block.stream, entries: block.entries };
}

// The SPU starting at a .sub's pack: concatenates the substream's payloads
// across MPEG program-stream packs until the whole packet is in.
// read(start, end) → Promise<Uint8Array>.
export async function spuFromSub(read, pos, stream) {
  const want = 0x20 + stream;
  let buf = new Uint8Array(0);
  // Have at least n bytes from pos in buf (false at the end of the file).
  const ensure = async n => {
    if (n <= buf.length) return true;
    const more = await read(pos + buf.length, pos + Math.max(n, buf.length + 4096));
    if (!more.length) return false;
    const all = new Uint8Array(buf.length + more.length);
    all.set(buf);
    all.set(more, buf.length);
    buf = all;
    return n <= buf.length;
  };
  let at = 0;
  let spu = null;
  let got = 0;
  for (let guard = 0; guard < 128; guard++) {
    if (!(await ensure(at + 14))) break;
    if (buf[at] !== 0 || buf[at + 1] !== 0 || buf[at + 2] !== 1) throw new Error('sub: lost sync');
    const code = buf[at + 3];
    if (code === 0xba) { // pack header (MPEG-2: 14 bytes and stuffing; MPEG-1: 12)
      at += (buf[at + 4] & 0xc0) === 0x40 ? 14 + (buf[at + 13] & 7) : 12;
      continue;
    }
    if (code === 0xb9) break; // end of stream
    const end = at + 6 + ((buf[at + 4] << 8) | buf[at + 5]);
    if (!(await ensure(end))) throw new Error('sub: cut short');
    if (code === 0xbd) { // private stream 1: the subtitles
      const hdr = at + 9 + buf[at + 8]; // after the MPEG-2 PES header
      if (buf[hdr] === want) {
        const payload = buf.subarray(hdr + 1, end);
        if (!spu) spu = new Uint8Array((payload[0] << 8) | payload[1]);
        const n = Math.min(payload.length, spu.length - got);
        spu.set(payload.subarray(0, n), got);
        got += n;
        if (got >= spu.length) return spu;
      }
    }
    at = end;
  }
  if (spu && got) return spu.subarray(0, got);
  throw new Error('sub: no packet');
}

// An SPU's commands: { start, stop (ms after the packet's time, stop may be
// null), x, y, w, h, colours [4 palette indexes], alpha [4 of 0-15], top, bottom }.
export function parseSpu(spu) {
  const size = (spu[0] << 8) | spu[1];
  let ctrl = (spu[2] << 8) | spu[3];
  const r = { start: 0, stop: null, x: 0, y: 0, w: 0, h: 0, colours: [0, 1, 2, 3], alpha: [0, 15, 15, 15], top: 0, bottom: 0, forced: false };
  for (let guard = 0; guard < 32 && ctrl + 4 <= Math.min(size, spu.length); guard++) {
    const ms = ((spu[ctrl] << 8) | spu[ctrl + 1]) * 1024 / 90;
    const next = (spu[ctrl + 2] << 8) | spu[ctrl + 3];
    let i = ctrl + 4;
    for (let done = false; !done && i < spu.length;) {
      switch (spu[i++]) {
        case 0x00: r.forced = true; r.start = ms; break;
        case 0x01: r.start = ms; break;
        case 0x02: r.stop = ms; break;
        case 0x03: r.colours = [spu[i + 1] & 15, spu[i + 1] >> 4, spu[i] & 15, spu[i] >> 4]; i += 2; break;
        case 0x04: r.alpha = [spu[i + 1] & 15, spu[i + 1] >> 4, spu[i] & 15, spu[i] >> 4]; i += 2; break;
        case 0x05: {
          const x1 = (spu[i] << 4) | (spu[i + 1] >> 4), x2 = ((spu[i + 1] & 15) << 8) | spu[i + 2];
          const y1 = (spu[i + 3] << 4) | (spu[i + 4] >> 4), y2 = ((spu[i + 4] & 15) << 8) | spu[i + 5];
          r.x = x1; r.y = y1; r.w = x2 - x1 + 1; r.h = y2 - y1 + 1;
          i += 6;
          break;
        }
        case 0x06: r.top = (spu[i] << 8) | spu[i + 1]; r.bottom = (spu[i + 2] << 8) | spu[i + 3]; i += 4; break;
        case 0xff: done = true; break;
        default: done = true; // unknown: stop reading this sequence
      }
    }
    if (next === ctrl) break;
    ctrl = next;
  }
  return r;
}

// The picture as ImageData, in the palette's colours.
export function decodeSpu(ctx, spu, r, palette) {
  if (r.w <= 0 || r.h <= 0 || r.w > 4096 || r.h > 4096) return null;
  const img = ctx.createImageData(r.w, r.h);
  const d = img.data;
  const rgba = r.colours.map((c, k) => {
    const p = palette[c] || [255, 255, 255];
    return [p[0], p[1], p[2], r.alpha[k] * 17];
  });
  // Each field: lines 0, 2, 4… from top, 1, 3, 5… from bottom.
  [r.top, r.bottom].forEach((start, field) => {
    let nib = start * 2; // position in nibbles
    const get = () => {
      const b = spu[nib >> 1];
      const v = nib & 1 ? b & 15 : b >> 4;
      nib++;
      return v;
    };
    for (let y = field; y < r.h; y += 2) {
      let x = 0;
      while (x < r.w) {
        if ((nib >> 1) >= spu.length) return;
        let v = get();
        if (v < 0x4) {
          v = (v << 4) | get();
          if (v < 0x10) {
            v = (v << 4) | get();
            if (v < 0x40) v = (v << 4) | get();
          }
        }
        let run = v >> 2;
        if (!run) run = r.w - x; // to the end of the line
        const c = rgba[v & 3];
        const n = Math.min(run, r.w - x);
        if (c[3]) {
          for (let k = 0, o = (y * r.w + x) * 4; k < n; k++, o += 4) {
            d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c[3];
          }
        }
        x += n;
      }
      if (nib & 1) nib++; // lines start on a byte
    }
  });
  return img;
}

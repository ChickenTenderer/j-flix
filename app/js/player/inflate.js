// Inflate (RFC 1951), with or without a zlib wrapper (RFC 1950), for the
// compressed subtitle packets mkvmerge writes. Tizen 6's browser has no
// DecompressionStream, and these packets are small (a few KB), so a plain
// synchronous decoder is enough. After tinf by Joergen Ibsen.

function Tree() {
  this.table = new Uint16Array(16);  // codes of each length
  this.trans = new Uint16Array(288); // code → symbol
}

function buildTree(t, lengths, off, num) {
  t.table.fill(0);
  for (let i = 0; i < num; i++) t.table[lengths[off + i]]++;
  t.table[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 0, sum = 0; i < 16; i++) { offs[i] = sum; sum += t.table[i]; }
  for (let i = 0; i < num; i++) if (lengths[off + i]) t.trans[offs[lengths[off + i]]++] = i;
}

const LENGTH_BASE = new Uint16Array(30), LENGTH_BITS = new Uint8Array(30);
const DIST_BASE = new Uint16Array(30), DIST_BITS = new Uint8Array(30);
function bases(bits, base, delta, first) {
  for (let i = 0; i < delta; i++) bits[i] = 0;
  for (let i = 0; i < 30 - delta; i++) bits[i + delta] = (i / delta) | 0;
  for (let i = 0, sum = first; i < 30; i++) { base[i] = sum; sum += 1 << bits[i]; }
}
bases(LENGTH_BITS, LENGTH_BASE, 4, 3);
bases(DIST_BITS, DIST_BASE, 2, 1);
LENGTH_BITS[28] = 0; LENGTH_BASE[28] = 258;

const FIXED_L = new Tree(), FIXED_D = new Tree();
(function () {
  const l = new Uint8Array(288);
  l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
  buildTree(FIXED_L, l, 0, 288);
  buildTree(FIXED_D, new Uint8Array(30).fill(5), 0, 30);
})();
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

export function inflate(src) {
  let pos = 0, tag = 0, bitcount = 0;
  // zlib wrapper: CMF/FLG header (deflate, header checksum ok); Adler-32 at the end is ignored.
  if (src.length > 2 && (src[0] & 0x0f) === 8 && ((src[0] << 8) | src[1]) % 31 === 0) pos = 2;
  let out = new Uint8Array(Math.max(1024, src.length * 4));
  let len = 0;
  const grow = n => {
    if (len + n <= out.length) return;
    const bigger = new Uint8Array(Math.max(out.length * 2, len + n));
    bigger.set(out.subarray(0, len));
    out = bigger;
  };
  const bit = () => {
    if (!bitcount--) {
      if (pos >= src.length) throw new Error('inflate: out of data');
      tag = src[pos++]; bitcount = 7;
    }
    const b = tag & 1; tag >>>= 1; return b;
  };
  const bits = (num, base) => {
    let v = 0;
    for (let i = 0; i < num; i++) v |= bit() << i;
    return v + base;
  };
  const symbol = t => {
    let sum = 0, cur = 0, l = 0;
    do {
      cur = 2 * cur + bit();
      l++;
      sum += t.table[l];
      cur -= t.table[l];
    } while (cur >= 0);
    return t.trans[sum + cur];
  };
  const lt = new Tree(), dt = new Tree();
  const lengths = new Uint8Array(288 + 32);
  const codeTree = new Tree();
  for (;;) {
    const final = bit();
    const type = bits(2, 0);
    if (type === 0) {
      bitcount = 0; // to the byte
      if (pos + 4 > src.length) throw new Error('inflate: out of data');
      const n = src[pos] | (src[pos + 1] << 8);
      pos += 4;
      grow(n);
      out.set(src.subarray(pos, pos + n), len);
      len += n; pos += n;
    } else if (type === 1 || type === 2) {
      let L = FIXED_L, D = FIXED_D;
      if (type === 2) {
        const hlit = bits(5, 257), hdist = bits(5, 1), hclen = bits(4, 4);
        lengths.fill(0, 0, 19);
        for (let i = 0; i < hclen; i++) lengths[CL_ORDER[i]] = bits(3, 0);
        buildTree(codeTree, lengths, 0, 19);
        for (let n = 0; n < hlit + hdist;) {
          const sym = symbol(codeTree);
          if (sym < 16) { lengths[n++] = sym; continue; }
          let prev = 0, rep;
          if (sym === 16) { prev = lengths[n - 1]; rep = bits(2, 3); }
          else if (sym === 17) rep = bits(3, 3);
          else rep = bits(7, 11);
          while (rep--) lengths[n++] = prev;
        }
        buildTree(lt, lengths, 0, hlit);
        buildTree(dt, lengths, hlit, hdist);
        L = lt; D = dt;
      }
      for (;;) {
        const sym = symbol(L);
        if (sym === 256) break;
        if (sym < 256) { grow(1); out[len++] = sym; continue; }
        const s = sym - 257;
        const n = bits(LENGTH_BITS[s], LENGTH_BASE[s]);
        const d = symbol(D);
        const back = len - bits(DIST_BITS[d], DIST_BASE[d]);
        grow(n);
        for (let i = 0; i < n; i++) out[len++] = out[back + i];
      }
    } else throw new Error('inflate: bad block');
    if (final) break;
  }
  return out.subarray(0, len);
}

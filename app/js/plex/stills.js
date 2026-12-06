// Episodes that all show the same picture (Black Doves Season 2: the agent
// gave each of the six the Season 1 poster, under its own address) get the
// episode's still from Plex's Discover. Compared by
// what the pictures show: a small grey 8×8 of each, the same within a few of
// its 64 bits. Checked once a season per run, after the page shows.
import { onUserChange, serverOf } from '../session.js';
import { listed } from './discover.js';
import { warn } from '../util/log.js';

const cache = new Map(); // season ratingKey → Promise<{ episode ratingKey: still }>
onUserChange(() => cache.clear());

// The picture as 64 bits: each pixel of a grey 8×8 lighter than the mean.
// Fetched as a blob first, so the canvas isn't tainted by another origin.
async function hash(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const blobUrl = URL.createObjectURL(await res.blob());
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = blobUrl;
    });
    const c = document.createElement('canvas');
    c.width = 8;
    c.height = 8;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    const grey = [];
    for (let i = 0; i < 64; i++) grey.push(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114);
    const mean = grey.reduce((a, b) => a + b, 0) / 64;
    return grey.map(g => (g > mean ? '1' : '0')).join('');
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

const distance = (a, b) => { let n = 0; for (let i = 0; i < 64; i++) if (a[i] !== b[i]) n++; return n; };

async function find(eps, season) {
  const server = serverOf(eps[0] || season); // the episodes' own server
  const hashes = {};
  await Promise.all(eps.filter(e => !e.missing && e.thumb).map(e =>
    hash(server.image(e.thumb, 64, 36)).then(h => { if (h) hashes[e.ratingKey] = h; }, () => {})));
  const keys = Object.keys(hashes);
  const alike = keys.filter(a => keys.some(b => b !== a && distance(hashes[a], hashes[b]) <= 4));
  if (!alike.length) return {};
  const list = await listed(season).catch(() => []);
  const out = {};
  eps.forEach(e => {
    if (alike.indexOf(String(e.ratingKey)) < 0) return;
    const still = list.find(x => x.type === 'episode' && x.index === e.index);
    if (still && still.thumb) out[e.ratingKey] = still.thumb;
  });
  return out;
}

// Gives eps (one season's, from the library) Discover's stills where two or
// more share a picture. season needs ratingKey, guid, parentGuid and index.
// Resolves to the list with those episodes as new objects (tiles only draw
// again for a new item), or null when nothing changed.
export async function fixStills(eps, season) {
  if (!season || !season.ratingKey || eps.filter(e => !e.missing).length < 2) return null;
  if (!cache.has(season.ratingKey)) {
    cache.set(season.ratingKey, find(eps, season).catch(e => { warn('episode stills failed', e.message); return {}; }));
  }
  const stills = await cache.get(season.ratingKey);
  let changed = false;
  const out = eps.map(e => {
    const s = stills[e.ratingKey];
    if (!s || e.thumb === s) return e;
    changed = true;
    return Object.assign({}, e, { thumb: s });
  });
  return changed ? out : null;
}

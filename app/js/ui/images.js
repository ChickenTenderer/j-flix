// Image loading tuned for a slow TV CPU:
//  - a few downloads at a time, newest request first (what's on screen now
//    matters more than what scrolled past),
//  - requests for nodes that were recycled before loading are dropped,
//  - one that fails is tried twice more,
//  - decode() runs off the main thread before the image is attached, so
//    attaching never stalls a frame.
const MAX_ACTIVE = 6;
const LOADED_MAX = 800;
const RETRIES = 2;     // a failed image is tried this many more times
const RETRY_MS = 1500; // ...after this long (twice as long the second time)

const queue = [];
let active = 0;
let turn = 0;
let turnScheduled = false;
const loaded = new Map(); // url -> true, in insertion order for LRU trimming

function remember(url) {
  loaded.delete(url);
  loaded.set(url, true);
  if (loaded.size > LOADED_MAX) loaded.delete(loaded.keys().next().value);
}

function attach(img, url, instant) {
  img.src = url;
  if (instant) {
    img.classList.add('in', 'now');
  } else {
    img.classList.remove('now');
    img.classList.add('in');
  }
}

function nextJob() {
  // Drain the newest paint turn first (so scrolling jumps ahead of off-screen
  // rows), but in FIFO order within that turn (top row left-to-right, then
  // second row left-to-right).
  let best = -1;
  let bestTurn = -Infinity;
  for (let i = 0; i < queue.length; i++) {
    if (queue[i].turn > bestTurn) { bestTurn = queue[i].turn; best = i; }
  }
  return best >= 0 ? queue.splice(best, 1)[0] : null;
}

function pump() {
  while (active < MAX_ACTIVE && queue.length) {
    const job = nextJob();
    if (!job || job.img._want !== job.url) continue;
    active++;
    const loader = new Image();
    loader.src = job.url;
    const done = ok => {
      active--;
      if (ok) {
        remember(job.url);
        if (job.img._want === job.url) attach(job.img, job.url, false);
      } else if ((job.tries || 0) < RETRIES) {
        // A poster that failed (the server busy making it) is tried again
        // rather than staying blank, as long as it's still wanted.
        setTimeout(() => {
          if (job.img._want !== job.url) return;
          queue.push({ img: job.img, url: job.url, tries: (job.tries || 0) + 1, turn: job.turn });
          pump();
        }, RETRY_MS * ((job.tries || 0) + 1));
      }
      pump();
    };
    if (loader.decode) loader.decode().then(() => done(true), () => done(false));
    else { loader.onload = () => done(true); loader.onerror = () => done(false); }
  }
}

// Point an <img> at a URL. Empty url clears it.
export function load(img, url) {
  if (img._want === url) return;
  img._want = url;
  if (!url) {
    img.classList.remove('in');
    img.removeAttribute('src');
    return;
  }
  if (loaded.has(url)) {
    attach(img, url, true);
    return;
  }
  img.classList.remove('in');
  if (!turnScheduled) {
    turnScheduled = true;
    Promise.resolve().then(() => { turnScheduled = false; turn++; });
  }
  queue.push({ img, url, turn });
  if (queue.length > 200) queue.splice(0, queue.length - 200);
  pump();
}

// Warm the cache without a target element (e.g. the next page of a grid).
export function prefetch(url) {
  if (Array.isArray(url)) { url.forEach(prefetch); return; }
  if (!url || loaded.has(url)) return;
  const sink = { _want: url, classList: { add() {}, remove() {} } };
  queue.unshift({ img: sink, url, turn: -1 });
  pump();
}

// True while posters are still queued or downloading.
export function busy() {
  return active > 0 || queue.length > 0;
}

// Screensaver: after a while with no key presses, a black screen with the J-FLIX
// logo bouncing around like the classic DVD logo, changing colour at each
// wall. Not while a video is playing (paused is fine). Any key wakes it and is
// otherwise ignored. The logo can also be the DVD one, tinted whole like the
// original: img/saver-dvd.png.
import { h } from '../util/dom.js';
import * as store from '../util/store.js';
import { warn } from '../util/log.js';
import { pref } from '../util/prefs.js';
import { W as SW, H as SH } from '../util/screen.js';
import { session } from '../session.js';
import { timeOfDay, clockMode } from '../util/format.js';
import { startPipes } from './pipes.js';
import { screensaverRunning } from './trailer.js';
import { startStarfield } from './starfield.js';
import { startBeziers } from './beziers.js';
import { startAurora, startNebula, startPlasma, startFireflies, startLava, startWaves, startPool } from './scenes.js';
import { startBlackHole } from './blackhole.js';

// The full-screen styles; each returns a stop function (the WebGL ones null without WebGL).
const GL_STYLES = { pipes: startPipes, starfield: startStarfield, beziers: startBeziers, scenes: startScenes };

// Ambient scenes: the one chosen in Settings, or with Random a different one
// each time, changing every few minutes while the screensaver stays up.
const SCENES = { aurora: startAurora, nebula: startNebula, plasma: startPlasma, fireflies: startFireflies, lava: startLava, waves: startWaves, pool: startPool, blackhole: startBlackHole };
const SCENE_MS = 5 * 60000;
let lastScene = '';

function startScenes(container) {
  const fixed = SCENES[pref('screensaverScene')];
  const pick = () => {
    const names = Object.keys(SCENES).filter(n => n !== lastScene);
    lastScene = names[Math.floor(Math.random() * names.length)];
    return SCENES[lastScene];
  };
  let stopScene = (fixed || pick())(container);
  if (!stopScene) return null;
  const timer = fixed ? 0 : setInterval(() => {
    stopScene();
    stopScene = pick()(container) || (() => {});
  }, SCENE_MS);
  return () => { clearInterval(timer); stopScene(); };
}

const SIZES = { logo: [460, 213], dvd: [440, 194] }; // on screen; the DVD image is 685×302
let W = 460;
let H = 213;
let kind = '';
let dvd = null;
const SPEED = 150; // px per second, each axis
const COLOURS = ['#FFF7E6', '#4FC3F7', '#81C784', '#E57373', '#BA68C8', '#FF8A65', '#4DB6AC'];

let el = null;
let moverX = null;  // slides left/right
let moverY = null;  // inside it, slides up/down
let logo = null;
let keyframes = null;
let letters = null;
let logo_ = null;     // the J-FLIX logo (wordmark + mark)
let ignoreKeysUntil = 0; // a preview ignores the key press that started it
let lastActivity = Date.now();
let running = false;
let colour = 0;
let prevColour = -1;
let stopPipes = null;

function build() {
  el = h('div', 'saver hidden', document.body);
  moverX = h('div', 'saver-x', el);
  moverY = h('div', 'saver-y', moverX);
  logo = h('div', 'saver-logo', moverY);
  // Each leg of either slide ends at a wall: change colour.
  moverX.addEventListener('animationiteration', bounce);
  moverY.addEventListener('animationiteration', bounce);
  keyframes = h('style', '', document.head);
  logo_ = h('div', 'saver-jflix', logo);
  letters = h('div', 'saver-jflix-img', logo_);
  dvd = h('div', 'saver-dvd', logo);
}

function setKind(k) {
  kind = k === 'dvd' ? 'dvd' : 'logo';
  [W, H] = SIZES[kind];
  if (kind === 'dvd' && !dvd.firstChild) h('div', 'saver-dvd-img', dvd);
  logo.style.width = W + 'px';
  logo.style.height = H + 'px';
  logo_.style.display = kind === 'logo' ? '' : 'none';
  dvd.style.display = kind === 'dvd' ? '' : 'none';
}

function bounce() {
  const choices = [];
  for (let i = 0; i < COLOURS.length; i++) {
    if (i !== colour && i !== prevColour) choices.push(i);
  }
  prevColour = colour;
  colour = choices[Math.floor(Math.random() * choices.length)];
  if (kind === 'dvd') dvd.firstChild.style.backgroundColor = COLOURS[colour];
  else letters.style.backgroundColor = COLOURS[colour];
}

// The bounce is two CSS animations, left/right and up/down, each running
// back and forth forever. The GPU runs them off the main thread, so the
// movement stays smooth whatever the app is doing. A random negative delay
// starts each at a random point and direction.
function startBounce() {
  const dw = SW - W, dh = SH - H;
  keyframes.textContent =
    '@keyframes saver-x { from { transform: translateX(0); } to { transform: translateX(' + dw + 'px); } }' +
    '@keyframes saver-y { from { transform: translateY(0); } to { transform: translateY(' + dh + 'px); } }';
  const tx = dw / SPEED, ty = dh / SPEED;
  moverX.style.animation = 'saver-x ' + tx + 's linear ' + (-Math.random() * tx * 2) + 's infinite alternate';
  moverY.style.animation = 'saver-y ' + ty + 's linear ' + (-Math.random() * ty * 2) + 's infinite alternate';
}

function stopBounce() {
  if (moverX) { moverX.style.animation = 'none'; moverY.style.animation = 'none'; }
}

function start() {
  if (!el) build();
  running = true;
  saverGen++;
  screensaverRunning(true);
  const style = pref('screensaverLogo');
  if (style === 'backdrops' || style === 'posters' || style === 'photos') { startBackdrops(style); return; }
  const glStyle = GL_STYLES[style];
  if (glStyle) {
    moverX.style.display = 'none';
    el.classList.remove('hidden');
    stopPipes = glStyle(el);
    if (stopPipes) return;
    moverX.style.display = ''; // no WebGL: fall back to the bouncing logo
  }
  moverX.style.display = '';
  setKind(style);
  bounce();
  el.classList.remove('hidden');
  startBounce();
}

function stop() {
  running = false;
  saverGen++;
  screensaverRunning(false);
  el.classList.add('hidden');
  stopBounce();
  stopBackdrops();
  if (stopPipes) { stopPipes(); stopPipes = null; }
}

// --- Backdrops, posters and photos: a slow slideshow or a cross-fading wall
// of tiles, with the title (or file name) and the time.

const SLIDE_MS = 20000; // as the backdrop's zoom (app.css saver-kb); includes 3s before the caption fades in
const CAPTION_DELAY_MS = 3000;
const COLLAGE_MS = 6000;
const COLLAGE_COUNT = 12;
let bd = null;
let slideTimer = 0;
let capTimer = 0;
let saverGen = 0;
let tileSeq = 0;

function buildBackdrops() {
  bd = h('div', 'saver-bd', el);
  bd.layers = [h('img', 'saver-bd-img', bd), h('img', 'saver-bd-img', bd)];
  bd.fgLayers = [h('img', 'saver-bd-fg', bd), h('img', 'saver-bd-fg', bd)];
  bd.layers.concat(bd.fgLayers).forEach(i => { i.alt = ''; });
  bd.front = 0;
  bd.collage = h('div', 'saver-collage', bd);
  bd.tiles = [];
  for (let n = 0; n < COLLAGE_COUNT; n++) {
    const cell = h('div', 'saver-tile', bd.collage);
    const a = h('img', 'saver-tile-img', cell);
    const b = h('img', 'saver-tile-img', cell);
    a.alt = '';
    b.alt = '';
    bd.tiles.push({ el: cell, layers: [a, b], front: 0, shownAt: 0 });
  }
  bd.capLayers = [0, 1].map(() => {
    const cap = h('div', 'saver-bd-cap', bd);
    return { el: cap, titleEl: h('div', 'saver-bd-title', cap), sub: h('div', 'saver-bd-sub', cap) };
  });
  bd.clock = h('div', 'saver-bd-clock', bd);
}

// Style + server id (+ photo library): what a deck was made from.
function sourceKey(style, server) {
  return style + ':' + server.id + ':' + (style === 'photos' ? String(pref('screensaverPhotoLibrary') || '') : '');
}

function photoPath(it) {
  return it.thumb || (it.Media && it.Media[0] && it.Media[0].Part && it.Media[0].Part[0] && it.Media[0].Part[0].key) || '';
}

function photoName(it) {
  const file = it.Media && it.Media[0] && it.Media[0].Part && it.Media[0].Part[0] && it.Media[0].Part[0].file;
  if (file) return file.replace(/^.*[\\/]/, '');
  return it.title || '';
}

function slideCaption(it, style) {
  if (style === 'photos') {
    return {
      title: photoName(it),
      sub: [it.parentTitle, it.year].filter(Boolean).join('  ·  '),
    };
  }
  return {
    title: it.title || '',
    sub: [it.year, it.type === 'show' && it.childCount ? it.childCount + (it.childCount === 1 ? ' season' : ' seasons') : ''].filter(Boolean).join('  ·  '),
  };
}

const isPhoto = m => m && m.type === 'photo' && Array.isArray(m.Media) && m.Media.length > 0 && !m.Media[0].videoCodec && !m.duration;
const isFolder = m => m && m.key && (!m.Media || !m.Media.length);

async function fetchSectionPhotos(server, sectionKey) {
  const found = [];
  const TARGET = 80;
  const MAX_DEPTH = 4;

  async function walk(path, depth) {
    if (found.length >= TARGET || depth > MAX_DEPTH) return;
    const mc = await server.get(path, {
      sort: 'random', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 60,
    }).catch(() => null);
    const items = (mc && (mc.Metadata || mc.Directory)) || [];
    const folders = [];
    for (const m of items) {
      if (isPhoto(m) && photoPath(m)) found.push(m);
      else if (isFolder(m)) folders.push(m);
    }
    if (found.length >= TARGET || !folders.length) return;
    // Shuffle subfolders so nested libraries sample across albums.
    for (let i = folders.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = folders[i]; folders[i] = folders[j]; folders[j] = t;
    }
    for (const f of folders.slice(0, 8)) {
      if (found.length >= TARGET) break;
      await walk(f.key, depth + 1);
    }
  }

  await walk('/library/sections/' + sectionKey + '/all', 0);
  return found;
}

// The deck: every photo, poster or backdrop in the libraries, in an order drawn
// at random, each shown once before any comes round again. Only the count is
// asked for; a picture's record is fetched when its turn comes. The order comes
// from a seed, kept with the place in it, so a restart goes on from there.
// Titles added since slot in, as libraries are read oldest addition first.
let deck = null; // { key, seed, cards: [{ path, params, at, rank, item }], pos }
const SKIPS_MAX = 40; // titles without the picture passed over in one go

function rankOf(seed, text) {
  let n = seed >>> 0;
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  n = Math.imul(n ^ (n >>> 16), 2246822507);
  n = Math.imul(n ^ (n >>> 13), 3266489909);
  return (n ^ (n >>> 16)) >>> 0;
}

function shuffleDeck(d, seed) {
  d.seed = seed;
  d.cards.forEach(c => { c.rank = rankOf(seed, c.id); });
  d.cards.sort((a, b) => a.rank - b.rank);
  d.pos = 0;
}

const newSeed = () => Math.floor(Math.random() * 4294967295);

async function loadSlides(style) {
  const server = session.server;
  const key = sourceKey(style, server);
  let sections;
  if (style === 'photos') {
    const all = await server.photoSections();
    const chosen = String(pref('screensaverPhotoLibrary') || '');
    const picked = chosen ? all.filter(s => String(s.key) === chosen) : all;
    sections = picked.length ? picked : all;
  } else {
    sections = (await server.sections()).filter(s => s.type === 'movie' || s.type === 'show');
  }
  const cards = [];
  await Promise.all(sections.map(async s => {
    const path = '/library/sections/' + s.key + '/all';
    const params = { type: style === 'photos' ? 13 : s.type === 'movie' ? 1 : 2, sort: 'addedAt:asc' };
    const mc = await server.get(path, Object.assign({ 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 0 }, params)).catch(() => null);
    const total = mc ? mc.totalSize || 0 : 0;
    for (let i = 0; i < total; i++) cards.push({ id: s.key + ':' + i, path, params, at: i });
    // A photo library that won't list its photos in one go: a sample from its folders.
    if (!total && style === 'photos') {
      (await fetchSectionPhotos(server, s.key)).forEach(m => cards.push({ id: 'p' + m.ratingKey, item: m }));
    }
  }));
  const saved = store.get('saverDeck:' + style);
  const d = { key, cards, pos: 0 };
  const isSame = saved && saved.key === key;
  shuffleDeck(d, isSame ? saved.seed : newSeed());
  if (isSame) {
    const at = d.cards.findIndex(c => c.rank > saved.rank);
    if (at < 0) shuffleDeck(d, newSeed()); else d.pos = at;
  }
  deck = d;
}

// The next picture to show, or null when there's none to be had.
async function nextSlide(style) {
  const server = session.server;
  const d = deck;
  if (!d || !server || d.key !== sourceKey(style, server)) return null;
  for (let n = 0; n < Math.min(SKIPS_MAX, d.cards.length); n++) {
    if (d.pos >= d.cards.length) shuffleDeck(d, newSeed());
    const card = d.cards[d.pos++];
    store.set('saverDeck:' + style, { key: d.key, seed: d.seed, rank: card.rank });
    let it = card.item;
    if (!it) {
      try {
        const mc = await server.get(card.path, Object.assign({ 'X-Plex-Container-Start': card.at, 'X-Plex-Container-Size': 1, excludeFields: 'summary' }, card.params));
        it = (mc.Metadata || [])[0];
      } catch (e) {
        warn('screensaver picture failed', e.message);
        return null;
      }
    }
    if (it && (style === 'photos' ? isPhoto(it) && photoPath(it) : style === 'posters' ? it.thumb : it.art)) return it;
  }
  return null;
}

function setCaption(next, cap) {
  const layer = bd.capLayers[next];
  layer.titleEl.textContent = cap.title;
  layer.sub.textContent = cap.sub;
  layer.el.classList.add('on');
  bd.capLayers[1 - next].el.classList.remove('on');
}

// Clear the previous name right away, then reveal the new one after 3s.
function scheduleCaption(next, cap, gen) {
  clearTimeout(capTimer);
  bd.capLayers.forEach(c => c.el.classList.remove('on'));
  capTimer = setTimeout(() => {
    capTimer = 0;
    if (running && gen === saverGen) setCaption(next, cap);
  }, CAPTION_DELAY_MS);
}

async function showSlide(style, gen) {
  const server = session.server;
  const it = await nextSlide(style);
  if (!it || !running || gen !== saverGen) return;
  const next = 1 - bd.front;
  const back = bd.layers[next];
  const cap = slideCaption(it, style);
  if (style === 'backdrops') {
    back.onload = () => {
      if (!running || gen !== saverGen) return;
      back.classList.remove('kb');
      void back.offsetWidth; // restart the drift
      back.classList.add('kb', 'on');
      bd.layers[bd.front].classList.remove('on');
      bd.front = next;
      scheduleCaption(next, cap, gen);
    };
    back.src = server.image(it.art, 1920, 1080);
    return;
  }
  // Single featured poster or photo filling the screen height or width,
  // over a server-blurred background filling the remaining gaps.
  const fg = bd.fgLayers[next];
  const imgPath = style === 'photos' ? photoPath(it) : it.thumb;
  const bgPath = style === 'posters' ? (it.art || it.thumb) : imgPath;
  const fgSrc = style === 'posters' ? server.image(imgPath, 720, 1080) : server.image(imgPath, 1920, 1080);
  back.onload = () => {
    if (!running || gen !== saverGen) return;
    back.classList.add('on');
    bd.layers[1 - next].classList.remove('on');
  };
  fg.onload = () => {
    if (!running || gen !== saverGen) return;
    fg.classList.add('on');
    bd.fgLayers[bd.front].classList.remove('on');
    bd.front = next;
    scheduleCaption(next, cap, gen);
  };
  back.src = server.image(bgPath, 640, 360, { blur: 40 });
  fg.src = fgSrc;
}

async function showTile(tileIdx, style, gen) {
  const server = session.server;
  const it = await nextSlide(style);
  if (!it || !running || gen !== saverGen) return;
  const tile = bd.tiles[tileIdx];
  const next = 1 - tile.front;
  const img = tile.layers[next];
  img.onload = () => {
    if (!running || gen !== saverGen) return;
    img.classList.add('on');
    tile.layers[tile.front].classList.remove('on');
    tile.front = next;
  };
  const imgPath = style === 'photos' ? photoPath(it) : it.thumb;
  img.src = style === 'posters' ? server.image(imgPath, 320, 480) : server.image(imgPath, 480, 360);
}

function pickCollageTile() {
  let oldest = Infinity;
  for (let i = 0; i < bd.tiles.length; i++) {
    if (bd.tiles[i].shownAt < oldest) oldest = bd.tiles[i].shownAt;
  }
  const first = [];
  let secondOldest = Infinity;
  for (let i = 0; i < bd.tiles.length; i++) {
    const t = bd.tiles[i].shownAt;
    if (t === oldest) first.push(i);
    else if (t < secondOldest) secondOldest = t;
  }
  if (first.length >= 2 || secondOldest === Infinity) {
    return first[Math.floor(Math.random() * first.length)];
  }
  if (Math.random() < 0.5) return first[0];
  const second = [];
  for (let i = 0; i < bd.tiles.length; i++) {
    if (bd.tiles[i].shownAt === secondOldest) second.push(i);
  }
  return second[Math.floor(Math.random() * second.length)];
}

function tickClock() {
  bd.clock.textContent = clockMode() === 'off' ? '' : timeOfDay(new Date());
}

async function startBackdrops(style) {
  if (!bd) buildBackdrops();
  const gen = saverGen;
  const collage = (style === 'posters' || style === 'photos') && pref('screensaverLayout') === 'collage';
  moverX.style.display = 'none';
  bd.style.display = '';
  bd.className = 'saver-bd'
    + (style !== 'backdrops' ? ' saver-' + style : '')
    + (collage ? ' saver-mode-collage' : style !== 'backdrops' ? ' saver-mode-single' : '')
    + (!pref('screensaverText') ? ' bare' : '')
    + (!pref('screensaverGradient') ? ' no-grad' : '');
  bd.capLayers.forEach(c => { c.el.classList.remove('on'); c.titleEl.textContent = ''; c.sub.textContent = ''; });
  el.classList.remove('hidden');
  tickClock();
  const server = session.server;
  if (server) {
    // Counted afresh each time, so new titles are in it.
    try { await loadSlides(style); } catch (e) { warn('screensaver pictures failed', e.message); }
  }
  if (!running || gen !== saverGen) return;
  clearInterval(slideTimer);
  if (collage) {
    tileSeq = 0;
    for (let i = 0; i < bd.tiles.length; i++) {
      bd.tiles[i].shownAt = 0;
      showTile(i, style, gen);
    }
    slideTimer = setInterval(() => {
      const pick = pickCollageTile();
      bd.tiles[pick].shownAt = ++tileSeq;
      showTile(pick, style, gen);
      tickClock();
    }, COLLAGE_MS);
  } else {
    showSlide(style, gen);
    slideTimer = setInterval(() => { showSlide(style, gen); tickClock(); }, SLIDE_MS);
  }
}

function stopBackdrops() {
  clearInterval(slideTimer);
  clearTimeout(capTimer);
  capTimer = 0;
  if (bd) {
    bd.style.display = 'none';
    bd.layers.forEach(i => { i.onload = null; i.classList.remove('on', 'kb'); });
    bd.fgLayers.forEach(i => { i.onload = null; i.classList.remove('on'); });
    bd.capLayers.forEach(c => c.el.classList.remove('on'));
    bd.tiles.forEach(t => t.layers.forEach(i => { i.onload = null; i.classList.remove('on'); }));
  }
}

function idle() {
  lastActivity = Date.now();
  if (running) stop();
}

// Playing (not paused) video keeps the screen awake.
function watching() {
  return document.documentElement.classList.contains('playing') && !document.querySelector('.screen.player.paused');
}

export function initScreensaver() {
  // The TV switching away (Power, Home, Art Mode): stop at once. A running
  // animation kept the TV from finishing the switch to standby.
  document.addEventListener('visibilitychange', () => { if (document.hidden) idle(); });
  window.addEventListener('blur', idle);

  setInterval(() => {
    const minutes = pref('screensaver');
    if (running || !minutes || document.hidden) return;
    if (watching()) { lastActivity = Date.now(); return; }
    if (Date.now() - lastActivity >= minutes * 60000) start();
  }, 5000);
}

// When the remote was last used (the player's "Still watching?" check).
export function lastKeyAt() {
  return lastActivity;
}

// Called for every key: true when it only woke the screensaver. Play over a
// paused video goes on to the player, so it plays again at once.
export function wake(action) {
  lastActivity = Date.now();
  if (!running) return false;
  if (Date.now() < ignoreKeysUntil) return true;
  stop();
  return !((action === 'play' || action === 'playpause') && document.querySelector('.screen.player.paused'));
}

// For testing: show it now.
export function showScreensaver() {
  if (running) return;
  ignoreKeysUntil = Date.now() + 700; // OK may auto-repeat
  start();
}

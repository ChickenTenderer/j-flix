// Full-screen ambience from Plex's UltraBlur corner colors, plus a hero image.
//
// Painting a full-screen CSS gradient takes ~2s on a 2022 TV CPU, and even a
// software canvas stretched to full screen costs ~100ms per change. Instead the
// ambience is a 2x2-pixel WebGL canvas (one pixel per corner color): WebGL
// output always lives on the GPU, so the compositor just stretches a 2x2
// texture over the screen and bilinear filtering produces the smooth blend.
// One shared instance sits behind every screen; two layers cross-fade.
import { h } from '../util/dom.js';
import { pref } from '../util/prefs.js';
import { Trailer } from './trailer.js';

const FALLBACK = { topLeft: '1b1f2b', topRight: '0f1118', bottomLeft: '2a2112', bottomRight: '0b0d12' };
const DIM = 0.78; // keep text readable on bright posters

// Settings → Theme → Background: Theme colour. The ambience then ignores the
// artwork and shows the theme's background, a touch lighter at the top left.
let themeBg = null;
function lift(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => Math.round(v + (255 - v) * amount));
}

function rgb(hex) {
  const n = parseInt(hex || '0b0d12', 16);
  return [(n >> 16 & 255) * DIM, (n >> 8 & 255) * DIM, (n & 255) * DIM];
}

function createLayer(parent, className) {
  const canvas = h('canvas', className, parent);
  canvas.width = 2;
  canvas.height = 2;
  const opts = { preserveDrawingBuffer: true, antialias: false, alpha: false, depth: false, stencil: false };
  canvas._gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
  if (!canvas._gl) canvas._ctx = canvas.getContext('2d');
  return canvas;
}

const themePixels = bg => pref('themeGradient')
  ? [lift(bg, 0.06), lift(bg, 0.025), lift(bg, 0.025), lift(bg, 0)]
  : [rgb(bg), rgb(bg), rgb(bg), rgb(bg)];

function paint(canvas, colors) {
  const c = colors || FALLBACK;
  const px = themeBg ? themePixels(themeBg)
    : [c.topLeft, c.topRight, c.bottomLeft, c.bottomRight].map(rgb);
  const gl = canvas._gl;
  if (gl) {
    gl.enable(gl.SCISSOR_TEST);
    px.forEach(([r, g, b], i) => {
      // GL's origin is bottom-left.
      gl.scissor(i % 2, i < 2 ? 1 : 0, 1, 1);
      gl.clearColor(r / 255, g / 255, b / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    });
    return;
  }
  const img = canvas._ctx.createImageData(2, 2);
  px.forEach(([r, g, b], i) => { img.data.set([r, g, b, 255], i * 4); });
  canvas._ctx.putImageData(img, 0, 0);
}

class Ambience {
  constructor(parent) {
    this.el = h('div', 'ambience', parent);
    this.layers = [createLayer(this.el, 'amb-layer on'), createLayer(this.el, 'amb-layer')];
    paint(this.layers[0], null);
    this.front = 0;
    this.key = '';
  }

  set(colors) {
    const key = colors ? colors.topLeft + colors.topRight + colors.bottomLeft + colors.bottomRight : '';
    if (key === this.key) return;
    this.key = key;
    this.colors = colors;
    const back = 1 - this.front;
    paint(this.layers[back], colors);
    this.layers[back].classList.add('on');
    this.layers[this.front].classList.remove('on');
    this.front = back;
  }
}

let shared = null;

export function setAmbienceTheme(bgHex) {
  if (themeBg === bgHex) return;
  themeBg = bgHex;
  if (shared) { const c = shared.colors; shared.key = '\u0000'; shared.set(c); }
}

export function refreshAmbience() {
  if (shared) { const c = shared.colors; shared.key = '\u0000'; shared.set(c); }
}

// The ambience's colour at a point of the screen (fx, fy from 0 to 1), as
// 'r,g,b': what the trailer's edges blend into (ui/trailer.js).
export function ambienceAt(fx, fy) {
  const c = (shared && shared.colors) || FALLBACK;
  const px = themeBg ? themePixels(themeBg)
    : [c.topLeft, c.topRight, c.bottomLeft, c.bottomRight].map(rgb);
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  // As the GPU stretches the 2×2 canvas: each colour at its pixel's centre
  // (a quarter in), blended between, flat beyond.
  const at = f => Math.max(0, Math.min(1, (f - 0.25) * 2));
  return mix(mix(px[0], px[1], at(fx)), mix(px[2], px[3], at(fx)), at(fy)).map(Math.round).join(',');
}

// Per-screen handle on the shared ambience: remembers the screen's colors so
// they can be restored when the screen comes back to the top.
export function useAmbience(initial) {
  if (!shared) shared = new Ambience(document.body.insertBefore(document.createElement('div'), document.body.firstChild));
  let colors = initial || null;
  return {
    set(c) { colors = c || null; shared.set(colors); },
    restore() { shared.set(colors); },
  };
}

let lastHeroUrl = '';

export class HeroArt {
  constructor(parent, className) {
    this.el = h('div', className || 'hero-art', parent);
    this.imgs = [h('img', 'hero-img', this.el), h('img', 'hero-img', this.el)];
    this.front = 0;
    this.url = '';
    this.token = 0;
    this.fade = h('div', 'hero-fade', this.el);
    this.trailer = null;
  }

  // Settings → Home → Trailers on Home: item's trailer over the picture once
  // the focus rests (ui/trailer.js); null stops it.
  playTrailer(item) {
    if (!this.trailer) this.trailer = new Trailer(this.el);
    this.trailer.want(item);
  }

  stopTrailer() { if (this.trailer) this.trailer.stop(); }
  destroy() { if (this.trailer) this.trailer.destroy(); }

  set(url) {
    if (url === this.url) return;
    const sameAsPrev = !this.url && !!url && url === lastHeroUrl;
    this.url = url;
    if (url) lastHeroUrl = url;
    const token = ++this.token;
    // Taken away (a step between Home's rows): quickly; a new one fades in as usual.
    this.el.classList.toggle('clearing', !url);
    this.el.classList.toggle('instant', sameAsPrev);
    if (!url) {
      this.imgs.forEach(i => i.classList.remove('on'));
      return;
    }
    const back = this.imgs[1 - this.front];
    if (sameAsPrev) {
      back.src = url;
      back.classList.add('on');
      this.imgs[this.front].classList.remove('on');
      this.front = 1 - this.front;
      return;
    }
    const loader = new Image();
    loader.src = url;
    const swap = () => {
      if (token !== this.token) return;
      back.src = url;
      back.classList.add('on');
      this.imgs[this.front].classList.remove('on');
      this.front = 1 - this.front;
    };
    if (loader.decode) loader.decode().then(swap, () => {});
    else loader.onload = swap;
  }
}

// Sleeves: looks laid over the picture while it plays (turned on in
// Settings → Playback → Sleeves, picked in the player's Options). The TV draws video beneath the web page,
// so a sleeve can only cover it: tint, darken or add texture. Greyscale,
// inverted colours or more contrast would need the video's own pixels.
import { h } from '../util/dom.js';

export const SLEEVES = {
  off: 'Off', dim: 'Dimmed', dimmer: 'Dimmed more', warm: 'Warm', cool: 'Cool',
  vignette: 'Dark edges', grain: 'Film grain', projector: 'Projector',
};
const GRAINY = { grain: 1, projector: 1 };

// One tile of noise, drawn once and repeated; app.css moves it about.
const NOISE_SIZE = 256;
let noise = '';
function noiseUrl() {
  if (noise) return noise;
  const c = document.createElement('canvas');
  c.width = c.height = NOISE_SIZE;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(NOISE_SIZE, NOISE_SIZE);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() < 0.5 ? 0 : 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = Math.random() * 46;
  }
  ctx.putImageData(img, 0, 0);
  noise = c.toDataURL('image/png');
  return noise;
}

// el: a .sleeve element over the video.
export function applySleeve(el, name) {
  const key = SLEEVES[name] ? name : 'off';
  el.innerHTML = '';
  el.className = 'sleeve sleeve-' + key;
  if (GRAINY[key]) h('div', 'sleeve-grain', el).style.backgroundImage = 'url(' + noiseUrl() + ')';
}

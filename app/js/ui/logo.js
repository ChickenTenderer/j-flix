// A title's logo image, or its name in text when it has none, or when the
// server can't deliver it (Plex sometimes lists a clearLogo whose file is
// missing: a 404, which the TV draws as a broken picture). Shows the title
// text while an uncached logo loads so there's never an empty gap; logos that
// failed once go straight to text.
import { setText } from '../util/dom.js';

const failed = new Set();

// fit(): sizes the title text once it's shown (fitText needs it on screen).
export function showLogo(img, title, src, text, fit) {
  clearTimeout(img._t);
  const asText = () => {
    clearTimeout(img._t);
    img.style.display = 'none';
    title.style.display = '';
    setText(title, text);
    fit();
  };
  const asLogo = () => {
    clearTimeout(img._t);
    title.style.display = 'none';
    img.style.display = '';
    img.style.visibility = '';
  };
  if (!src || failed.has(src)) { img._src = ''; asText(); return; }
  if (img._src === src) {
    if (img.complete && img.naturalWidth > 0) asLogo();
    return;
  }
  img._src = src;
  // Wait briefly for the logo before falling back to text so cached/fast logos
  // never flicker plain text first.
  title.style.display = 'none';
  img.style.visibility = 'hidden';
  img._t = setTimeout(() => { if (img._src === src) asText(); }, 250);
  img.onload = () => { if (img._src === src) asLogo(); };
  img.onerror = () => {
    failed.add(src);
    if (img._src === src) { img._src = ''; asText(); }
  };
  img.src = src;
  if (img.complete && img.naturalWidth > 0) asLogo();
}

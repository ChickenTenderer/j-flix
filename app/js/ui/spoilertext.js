// Hide spoilers: a summary drawn blurred. The text is laid out in a canvas in
// the summary's own font and lines, then blurred there once (a picture, so no
// seams where the TV's GPU tiles a large text-shadow, and smoother than one).
// The paragraph keeps its place but is hidden; the canvas lies over it, with
// room on every side for the blur and a fade over the bottom.
import { toggleClass } from '../util/dom.js';

const PAD = 40;  // room for the blur around the text
const BLUR = 11; // px

export function blurSummary(wrap, p, on) {
  toggleClass(wrap, 'spoiler', on);
  if (wrap._blurRaf) { cancelAnimationFrame(wrap._blurRaf); wrap._blurRaf = 0; }
  let c = wrap._blur;
  if (!on) { if (c) c.style.display = 'none'; return; }
  if (!c) {
    c = wrap._blur = document.createElement('canvas');
    c.className = 'spoiler-canvas';
    wrap.insertBefore(c, wrap.firstChild.nextSibling);
  }
  c.style.display = '';
  const draw = () => paint(c, p);
  // Defer layout reads and shadowBlur canvas rendering off the keypress frame.
  wrap._blurRaf = requestAnimationFrame(() => {
    wrap._blurRaf = 0;
    draw();
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
}

function paint(c, p) {
  const text = (p.textContent || '').replace(/\s+/g, ' ').trim();
  const width = p.clientWidth;
  if (!width || !text) return;
  const cs = getComputedStyle(p);
  const size = parseFloat(cs.fontSize) || 24;
  const lh = parseFloat(cs.lineHeight) || size * 1.45;
  const maxLines = Math.max(1, Math.floor((p.clientHeight || lh * 3) / lh + 0.01));
  const key = text + '|' + width + '|' + cs.font + '|' + maxLines;
  if (c._key === key) return;
  c._key = key;
  const ctx = c.getContext('2d');
  ctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + size + 'px ' + cs.fontFamily;
  // Its lines as the paragraph wraps them, up to the lines it shows.
  const lines = [];
  let line = '';
  text.split(' ').forEach(w => {
    const next = line ? line + ' ' + w : w;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = w; } else line = next;
  });
  if (line) lines.push(line);
  const shown = lines.slice(0, maxLines);
  c.width = width + PAD * 2;
  c.height = Math.round(shown.length * lh + PAD * 2);
  c.style.left = (p.offsetLeft - PAD) + 'px';
  c.style.top = (p.offsetTop - PAD) + 'px';
  ctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + size + 'px ' + cs.fontFamily; // a resize resets it
  // The text itself is drawn off the canvas; only its blurred shadow lands
  // on it (shadowBlur works everywhere; ctx.filter may not on Tizen 6).
  const rgb = getComputedStyle(document.documentElement).getPropertyValue('--cream-rgb').trim() || '237, 237, 237';
  const away = c.width + 100;
  ctx.fillStyle = '#000';
  ctx.shadowColor = 'rgba(' + rgb + ', 0.85)';
  ctx.shadowBlur = BLUR * 2;
  ctx.shadowOffsetX = away;
  ctx.textBaseline = 'middle';
  shown.forEach((l, i) => ctx.fillText(l, PAD - away, PAD + i * lh + lh / 2));
}

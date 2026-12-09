// The line above a poster grid (library, Diary films) about the focused
// title: its name, then year · length · rating. The details always show; a
// name too long for the rest of the line gives way first, to its main part
// (before the colon), then to "…".
import { h, mainTitle, overflows } from '../util/dom.js';

export function setFocusLine(el, title, meta = '') {
  title = title || '';
  if (el._ft === title && el._fm === meta) return;
  el._ft = title;
  el._fm = meta;
  if (el._raf) { cancelAnimationFrame(el._raf); el._raf = 0; }
  el.textContent = '';
  if (!title && !meta) return;
  const t = h('span', 'lf-title', el);
  t.textContent = title;
  if (meta) h('span', 'lf-meta', el).textContent = meta;
  // Measure on the next frame so the keypress doesn't force a synchronous reflow.
  el._raf = requestAnimationFrame(() => {
    el._raf = 0;
    if (el._ft === title && overflows(t)) t.textContent = mainTitle(title);
  });
}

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
  el.textContent = '';
  if (!title && !meta) return;
  const t = h('span', 'lf-title', el);
  t.textContent = title;
  if (meta) h('span', 'lf-meta', el).textContent = meta;
  if (overflows(t)) t.textContent = mainTitle(title);
}

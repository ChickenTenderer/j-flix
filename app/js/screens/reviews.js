// A review read whole, over the page it's on (a title's Details and request
// page), as on a title page: the text, then its comments. ▲▼ scroll, OK or
// Back closes.
import { h, setText } from '../util/dom.js';
import { ago } from '../ui/tile.js';
import { reviewComments } from '../plex/discover.js';
import { starText } from '../ui/rating.js';

export function reviewPanel(parent) {
  const more = h('div', 'detail-more hidden', parent);
  const moreBox = h('div', 'detail-more-box', more);
  const moreTitle = h('h2', 'detail-more-title', moreBox);
  const moreText = h('div', 'detail-more-text', moreBox);
  h('div', 'detail-more-hint', moreBox).textContent = '▲▼ Scroll · OK or Back to close';

  function open(r) {
    setText(moreTitle, r.author + (r.critic ? '  ·  ' + r.source : r.date ? '  ·  ' + ago(r.date) : ''));
    moreText.innerHTML = '';
    const q = h('div', 'review', moreText);
    if (r.rating != null) h('div', 'review-stars', q).textContent = starText(r.rating);
    h('div', 'review-text', q).textContent = '“' + r.text + '”';
    if (r.reactions) h('div', 'review-by', q).textContent = '♥ ' + r.reactions;
    moreText.scrollTop = 0;
    more.classList.remove('hidden');
    if (!r.comments) return;
    h('div', 'side-heading', moreText).textContent = 'Comments (' + r.comments + ')';
    const list = h('div', '', moreText);
    setText(list, 'Loading…');
    reviewComments(r).then(cs => {
      if (!list.parentNode) return;
      list.innerHTML = '';
      if (!cs.length) { setText(list, 'Couldn\'t load them.'); return; }
      cs.forEach(c => {
        const e = h('div', 'side-entry', list);
        const t = h('div', 'side-body', e);
        h('div', 'side-head', t).textContent = c.author;
        h('div', 'side-dim', t).textContent = ago(c.date) + (c.reactions ? '   ·   ♥ ' + c.reactions : '');
        h('div', 'side-text', t).textContent = c.text;
      });
    });
  }

  return {
    open,
    isOpen: () => !more.classList.contains('hidden'),
    // While open, every key is the panel's.
    onKey(action) {
      if (action === 'up' || action === 'down') moreText.scrollTop += action === 'down' ? 156 : -156;
      if (action === 'back' || action === 'enter') more.classList.add('hidden');
      return true;
    },
  };
}

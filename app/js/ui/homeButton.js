// The way back to Home from deep in the app (two pages in or more; one page
// in, Back is the way): ▲ from the top of a page shows Home and Settings (as
// on Velox for Apple TV; ◀▶ between them). OK on Home goes Home; on Settings, it opens over the page, so Back comes back to it.
// ▼ or Back returns to the page. Settings itself offers only Home.
import { h, toggleClass } from '../util/dom.js';
import * as router from '../router.js';
import { home, gear } from './icons.js';
import { openSettings } from '../nav.js';

export function showHomeButton() {
  const el = h('div', 'home-jump', document.body);
  const add = (icon, label) => {
    const b = h('div', 'btn btn-sm', el);
    b.innerHTML = icon;
    h('span', '', b).textContent = label;
    return b;
  };
  const buttons = [{ el: add(home, 'Home'), run: () => router.home() }];
  const top = router.top();
  if (!top || top.name !== 'settings') buttons.push({ el: add(gear, 'Settings'), run: openSettings });
  let index = 0;
  const render = () => buttons.forEach((b, i) => toggleClass(b.el, 'focus', i === index));
  render();
  const close = () => {
    router.setModal(null);
    if (el.parentNode) el.parentNode.removeChild(el);
  };
  router.setModal({
    onKey(action) {
      if (action === 'left' || action === 'right') { index = Math.max(0, Math.min(buttons.length - 1, index + (action === 'right' ? 1 : -1))); render(); }
      else if (action === 'enter') { close(); buttons[index].run(); }
      else if (action === 'down' || action === 'back') close();
    },
  });
}

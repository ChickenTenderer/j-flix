// Low-key Ko-fi support prompts with an offline QR code:
//  - showWhatsNew(): once per version update, when Home opens.
//  - showThankYou(): once after 10 completed watches, when returning to Home.
// Both can be previewed on Home with Channel Up (#2) and Channel Down (#3).
import { h, toggleClass } from '../util/dom.js';
import { VERSION } from '../config.js';
import * as router from '../router.js';
import * as store from '../util/store.js';
import qrcode from '../vendor/qrcode.js';

export const KOFI_URL = 'https://ko-fi.com/chickentenderer';
const KOFI_LABEL = 'ko-fi.com/chickentenderer';
const WATCH_THRESHOLD = 10;
const LATER_STEP = 10;

let qrMarkup = '';
let shownThankYou = false;
let checkedUpdate = false;

function qrSvg() {
  if (!qrMarkup) {
    const code = qrcode(0, 'M');
    code.addData(KOFI_URL);
    code.make();
    qrMarkup = code.createSvgTag({ scalable: true, margin: 2 });
  }
  return qrMarkup;
}

function showCard({ title, body, qrNote, buttons }) {
  const el = h('div', 'menu-overlay', document.body);
  const box = h('div', 'support-box', el);
  const main = h('div', 'support-main', box);
  h('div', 'menu-title', main).textContent = title;
  h('p', 'support-body', main).textContent = body;
  const bar = h('div', 'update-buttons', main);
  const btns = buttons.map(b => {
    const node = h('div', 'menu-row update-button', bar);
    node.textContent = b.label;
    return { el: node, run: b.run };
  });
  const side = h('div', 'support-qr', box);
  const code = h('div', 'support-qr-code', side);
  code.innerHTML = qrSvg();
  h('div', 'support-qr-note', side).textContent = qrNote;
  h('div', 'support-qr-url', side).textContent = KOFI_LABEL;

  let focus = 0;
  const render = () => btns.forEach((b, i) => toggleClass(b.el, 'focus', i === focus));
  render();

  const close = () => {
    router.setModal(null);
    if (el.parentNode) el.parentNode.removeChild(el);
  };
  router.setModal({
    onKey(action) {
      if (action === 'left') focus = Math.max(0, focus - 1);
      else if (action === 'right') focus = Math.min(btns.length - 1, focus + 1);
      else if (action === 'back' || action === 'menu') { close(); return; }
      else if (action === 'enter') { close(); btns[focus].run(); return; }
      render();
    },
  });
}

// #2 — One-time post-update card.
export function showWhatsNew() {
  showCard({
    title: 'Updated to J-FLIX ' + VERSION,
    body: 'J-FLIX is up to date. You can read the full release notes anytime in Settings → About. If J-FLIX makes movie night a little easier, a tip helps keep it going - and buys Thor and Taco some new toys.',
    qrNote: 'Buy Thor & Taco a toy',
    buttons: [{ label: 'OK', run: () => {} }],
  });
}

// #3 — Gentle thank-you card after 10 completed watches.
export function showThankYou() {
  shownThankYou = true;
  const watched = store.get('watchesCompleted') || 0;
  showCard({
    title: 'Enjoying J-FLIX? That\'s ' + watched + ' things watched!',
    body: 'J-FLIX is free and built in my spare time. I\'m not a coffee drinker, so tips go toward toys for my dogs - a blind husky Thor, and beagle Taco.',
    qrNote: 'Scan to support J-FLIX',
    buttons: [
      {
        label: 'Maybe later',
        run: () => {
          const count = store.get('watchesCompleted') || 0;
          store.set('supportNextAt', count + LATER_STEP);
        },
      },
      {
        label: 'Don\'t show again',
        run: () => { store.set('supportDismissed', true); },
      },
    ],
  });
}

// Called when Home is shown: on a version bump, show #2 once; on first install
// just record the current version quietly.
export function checkWhatsNew() {
  if (checkedUpdate) return;
  checkedUpdate = true;
  const last = store.get('lastSeenVersion');
  store.set('lastSeenVersion', VERSION);
  if (!last || last === VERSION) return;
  setTimeout(() => {
    if (router.top() && router.top().name === 'home' && !router.hasModal()) showWhatsNew();
  }, 800);
}

// Called when a movie or episode finishes playing (scrobbled).
export function recordWatch() {
  if (store.get('supportDismissed')) return;
  const count = (store.get('watchesCompleted') || 0) + 1;
  store.set('watchesCompleted', count);
}

// Called when Home is shown: checks the stored watch count directly so it still
// shows on next launch even if the user closed J-FLIX right after their 10th watch.
export function maybeShowThankYou() {
  if (shownThankYou || store.get('supportDismissed')) return;
  const count = store.get('watchesCompleted') || 0;
  const nextAt = store.get('supportNextAt') || WATCH_THRESHOLD;
  if (count < nextAt) return;
  setTimeout(() => {
    if (!shownThankYou && router.top() && router.top().name === 'home' && !router.hasModal()) showThankYou();
  }, 600);
}

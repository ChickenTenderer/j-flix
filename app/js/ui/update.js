// A newer J-FLIX: our GitHub releases say what the latest version is and what's
// new in it (its notes' "What's new"). Updating is Apps2Samsung's: an app
// can't install packages, but TV-Store (Apps2Samsung on the TV) can, and opens
// on an app's page when another app asks it to (data "app": its catalog name).
import { VERSION } from '../config.js';
import { h, setTransform, toggleClass } from '../util/dom.js';
import * as store from '../util/store.js';
import * as router from '../router.js';
import { pref } from '../util/prefs.js';
import { log, warn } from '../util/log.js';

const LATEST = 'https://api.github.com/repos/ChickenTenderer/J-FLIX/releases/latest';
const TV_STORE = 'A2STVStore.Store';
const EVERY = 12 * 3600 * 1000; // between automatic looks

// 'v1.6.1' newer than '1.6.0'?
export function isNewer(a, b) {
  const p = v => String(v || '').replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// The latest release, { version, notes, url, at }; from the last look when
// that's recent, unless force. Throws when GitHub can't be reached.
export async function latestRelease(force = false) {
  const saved = store.get('update', null);
  if (!force && saved && Date.now() - saved.at < EVERY) return saved;
  const res = await fetch(LATEST, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error('GitHub ' + res.status);
  const r = await res.json();
  const info = { version: String(r.tag_name || '').replace(/^v/i, ''), notes: whatsNew(r.body || ''), url: r.html_url || '', at: Date.now() };
  store.set('update', info);
  return info;
}

// The newer release, if there is one.
export async function newerRelease(force = false) {
  const info = await latestRelease(force);
  return isNewer(info.version, VERSION) ? info : null;
}

// What the last look found, without looking (Settings shows it).
export function knownRelease() {
  return store.get('update', null);
}

// The notes' "What's new" section (all of them when there's no such heading).
function whatsNew(md) {
  const text = md.replace(/\r\n?/g, '\n');
  const m = /^##\s*What'?s new\s*$/im.exec(text);
  const from = m ? text.slice(m.index + m[0].length) : text;
  const next = /^##\s/m.exec(from);
  return (next ? from.slice(0, next.index) : from).trim();
}

// Markdown, as plain blocks: **Heading** lines, - bullets, paragraphs.
function noteBlocks(md, into) {
  const inline = s => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');
  md.split('\n').forEach(raw => {
    const line = raw.trim();
    if (!line || /^```/.test(line)) return;
    let m;
    if ((m = /^\*\*(.+)\*\*$/.exec(line)) || (m = /^#{1,6}\s+(.+)$/.exec(line))) h('div', 'update-h', into).textContent = inline(m[1]);
    else if ((m = /^[-*]\s+(.+)$/.exec(line))) h('div', 'update-li', into).textContent = inline(m[1]);
    else h('div', 'update-p', into).textContent = inline(line);
  });
}

export function hasTvStore() {
  try { return !!tizen.application.getAppInfo(TV_STORE); } catch (e) { return false; }
}

function openTvStore() {
  return new Promise((resolve, reject) => {
    try {
      const data = [new tizen.ApplicationControlData('app', ['J-FLIX'])];
      const ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/default', null, null, null, data);
      tizen.application.launchAppControl(ctl, TV_STORE, resolve, reject, null);
    } catch (e) { reject(e); }
  });
}

// The release's notes, with Update in TV-Store (when it's on the TV) and Later.
export function showUpdate(info) {
  const store_ = hasTvStore();
  const el = h('div', 'menu-overlay', document.body);
  const box = h('div', 'update-box', el);
  h('div', 'menu-title', box).textContent = 'J-FLIX ' + info.version + ' is out';
  h('div', 'menu-sub', box).textContent = 'You have ' + VERSION + '. What\'s new:';
  const clip = h('div', 'update-clip', box);
  const notes = h('div', 'update-notes', clip);
  noteBlocks(info.notes || 'See the release on GitHub.', notes);
  h('div', 'update-how', box).textContent = store_
    ? 'TV-Store installs it over this copy; your sign-in and settings stay. It can take TV-Store a few hours to get a new version.'
    : 'To update, install J-FLIX again with Apps2Samsung on a phone or computer; your sign-in and settings stay. With TV-Store from Apps2Samsung on this TV, you can update right here.';
  const bar = h('div', 'update-buttons', box);
  const buttons = (store_ ? [{ label: 'Update in TV-Store', run: () => openTvStore().then(() => log('TV-Store opened on J-FLIX'), e => warn('TV-Store did not open', e && e.message)) }] : [])
    .concat([{ label: store_ ? 'Later' : 'OK', run: () => {} }]);
  buttons.forEach(b => { b.el = h('div', 'menu-row update-button', bar); b.el.textContent = b.label; });
  let focus = 0;
  let y = 0;
  const render = () => {
    buttons.forEach((b, i) => toggleClass(b.el, 'focus', i === focus));
    setTransform(notes, 'translateY(' + (-y) + 'px)');
  };
  render();
  const close = () => { router.setModal(null); if (el.parentNode) el.parentNode.removeChild(el); };
  router.setModal({
    onKey(action) {
      const room = Math.max(0, notes.offsetHeight - clip.clientHeight);
      if (action === 'up') y = Math.max(0, y - 160);
      else if (action === 'down') y = Math.min(room, y + 160);
      else if (action === 'left') focus = Math.max(0, focus - 1);
      else if (action === 'right') focus = Math.min(buttons.length - 1, focus + 1);
      else if (action === 'back' || action === 'menu') { close(); return; }
      else if (action === 'enter') { close(); buttons[focus].run(); return; }
      render();
    },
  });
}

// Once per launch, a while after Home is up: a newer version not shown yet
// gets its notice, when Home is on screen with nothing over it.
export function notifyUpdate() {
  if (!pref('updateCheck')) return;
  setTimeout(async () => {
    let info;
    try { info = await newerRelease(); } catch (e) { warn('update check failed', e.message); return; }
    if (!info || store.get('updateShown') === info.version) return;
    let tries = 0;
    const tryShow = () => {
      const top = router.top();
      if (top && top.name === 'home' && !router.hasModal() && !document.querySelector('.saver:not(.hidden)')) {
        store.set('updateShown', info.version);
        showUpdate(info);
      } else if (++tries < 20) setTimeout(tryShow, 30000);
    };
    tryShow();
  }, 8000);
}

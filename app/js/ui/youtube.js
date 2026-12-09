// Plays a YouTube video (season recaps). On the TV, YouTube's embedded player
// fills the screen inside J-FLIX, held by a page J-FLIX's own service serves on
// 127.0.0.1 (see LOCAL_PAGE); if that service doesn't start or YouTube
// refuses, OK opens Samsung's YouTube app instead.
// In a desktop browser, a new tab on youtube.com (Chrome won't let J-FLIX
// unmute an embedded player), or the embedded player if the tab is blocked.
// YouTube's controls are hidden and the remote drives the player through
// YouTube's postMessage API: OK / play-pause to pause, left/right (or
// rewind/fast-forward) to skip 10 s, Back to close. The frame never takes
// focus, so keys always reach J-FLIX.
import { h, toggleClass } from '../util/dom.js';
import * as router from '../router.js';
import { isTizen } from '../platform/tizen.js';
import { wake } from './screensaver.js';
import { log, warn } from '../util/log.js';
import { stopTheme } from './themeMusic.js';

const YOUTUBE_APP = '111299001912'; // Samsung's YouTube app
// The player page (yt.html) holds YouTube's player and passes messages both
// ways. Needed on the TV, where J-FLIX runs from a local file and YouTube won't
// play straight in it (error 153): J-FLIX's own service serves it on 127.0.0.1
// (service/youtube.js). A desktop browser loads it from J-FLIX's own address.
const SERVICE = 'JFlixApp01.youtube';
const LOCAL_PAGE = 'http://127.0.0.1:41817/yt.html';

// Starts the service and resolves once it's serving (rejects after 5 s).
function startService() {
  return new Promise((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error('no reply')), 5000);
    const fail = e => { clearTimeout(guard); reject(e); };
    try {
      const ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/pick', null, null, null, []);
      tizen.application.launchAppControl(ctl, SERVICE, () => {}, fail, {
        onsuccess: data => {
          clearTimeout(guard);
          const status = (data.find(d => d.key === 'status') || { value: [''] }).value[0];
          if (/^ready/.test(status)) resolve(); else reject(new Error(status || 'no status'));
        },
        onfailure: () => fail(new Error('replied with failure')),
      });
    } catch (e) {
      fail(e);
    }
  });
}
const SKIP = 10;

function openInApp(id) {
  return new Promise((resolve, reject) => {
    try {
      const data = [new tizen.ApplicationControlData('PAYLOAD', [JSON.stringify({ values: 'v=' + id })])];
      const ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', null, null, null, data);
      tizen.application.launchAppControl(ctl, YOUTUBE_APP, () => { log('YouTube app opened on', id); resolve(); }, e => reject(e), null);
    } catch (e) {
      reject(e);
    }
  });
}

const clock = s => {
  s = Math.max(0, Math.floor(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

// Starts muted (Chrome always lets a muted video start), then turns the sound
// on; if Chrome keeps it muted, the bar says so and OK turns it on.
function openEmbedded(id, title, page, cc) {
  stopTheme(true); // the season page stays up underneath: its theme would play over the recap
  let time = 0, duration = 0, state = -1, hideTimer = 0, ended = 0, muted = true, heard = false, soundTried = false, checking = 0;
  const el = h('div', 'yt-overlay', document.body);
  const frame = h('iframe', 'yt-frame', el);
  // Muted at first only in a browser, where Chrome won't start it with sound;
  // the TV lets it start with sound (and a muted start picks a lower quality).
  muted = !isTizen;
  const origin = page.slice(0, page.indexOf('/', 8));
  frame.src = page + '?v=' + encodeURIComponent(id) + (muted ? '&mute=1' : '') + (cc ? '&cc=' + encodeURIComponent(cc) : '');
  // Covers what YouTube draws over the picture: its title bar while it starts,
  // and title, share and More videos while paused.
  h('div', 'yt-cover', el);
  frame.allow = 'autoplay; encrypted-media';
  frame.tabIndex = -1;
  frame.setAttribute('frameborder', '0');

  // J-FLIX's own bar: title, a progress line and the time, shown on any key.
  const bar = h('div', 'yt-bar', el);
  h('div', 'yt-title', bar).textContent = title || '';
  const line = h('div', 'yt-line', bar);
  const fill = h('div', 'yt-fill', line);
  const row = h('div', 'yt-row', bar);
  const stateEl = h('span', 'yt-state', row);
  const timeEl = h('span', 'yt-time', row);
  const keysEl = h('span', 'yt-keys', row);

  let startedAt = 0, coverTimer = 0;
  const cover = () => {
    toggleClass(el, 'yt-paused', state === 2 || state === 0);
    toggleClass(el, 'yt-starting', state !== 2 && (state !== 1 || Date.now() - startedAt < 4000));
  };
  const draw = () => {
    if (state === 1 && !startedAt) { startedAt = Date.now(); coverTimer = setTimeout(cover, 4100); }
    cover();
    fill.style.width = duration ? Math.min(100, time / duration * 100) + '%' : '0';
    timeEl.textContent = duration ? clock(time) + ' / ' + clock(duration) : '';
    keysEl.textContent = (state === 2 ? 'OK play' : 'OK pause') + '  ·  ◀ ▶ 10 s  ·  Back close';
    stateEl.textContent = state === 2 ? 'Paused' : state === 3 || state === -1 ? 'Loading…' : state === 0 ? 'Ended' : muted && soundTried ? 'Sound off · OK for sound' : '';
  };
  const show = (keep) => {
    el.classList.add('yt-show');
    clearTimeout(hideTimer);
    if (!keep) hideTimer = setTimeout(() => { if (state === 1) el.classList.remove('yt-show'); }, 3500);
  };

  const send = (func, args) => {
    try { frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: args || [], id: 1, channel: 'widget' }), origin); } catch (e) { /* frame gone */ }
  };
  // Chrome pauses a video that's unmuted without a key press it counts: then
  // carry on muted and leave the sound to OK.
  const sound = () => {
    send('unMute'); send('setVolume', [100]);
    clearTimeout(checking);
    checking = setTimeout(() => { checking = 0; }, 1500);
  };
  const stopChecking = () => { clearTimeout(checking); checking = 0; };
  const blocked = () => {
    clearTimeout(checking); checking = 0;
    send('mute'); send('playVideo');
    muted = true;
  };
  const onMessage = e => {
    if (e.source !== frame.contentWindow) return;
    let d;
    try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (x) { return; }
    if (!d) return;
    if (d.event === 'onReady') send('playVideo');
    const info = d.info;
    if (d.event === 'infoDelivery' || d.event === 'initialDelivery' || d.event === 'onStateChange') heard = true;
    if (info && typeof info === 'object' && info.muted != null) muted = info.muted;
    if (d.event === 'onStateChange' && typeof info === 'number') { state = info; show(state !== 1); }
    if (d.event === 'infoDelivery' && info) {
      if (info.currentTime != null) time = info.currentTime;
      if (info.duration) duration = info.duration;
      if (info.playerState != null && info.playerState !== state) { state = info.playerState; show(state !== 1); }
    }
    if (state === 2 && checking) blocked();
    if (state === 1 && !soundTried && muted) { soundTried = true; sound(); setTimeout(() => { draw(); if (muted) show(true); }, 1200); }
    if (state === 0 && !ended) ended = setTimeout(() => close(), 0); // back to J-FLIX before YouTube's suggestions
    if (d.event === 'onError') { state = -2; stateEl.textContent = 'YouTube can’t play this video here' + (isTizen ? ' · OK opens the YouTube app' : ''); show(true); return; }
    draw();
  };
  window.addEventListener('message', onMessage);
  // Ask the player to report its state and time (YouTube's handshake).
  const listen = () => { try { frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), origin); } catch (e) { /* not loaded */ } };
  const listening = setInterval(() => { if (heard) clearInterval(listening); else listen(); }, 400);

  // No key presses while it plays: keep J-FLIX's screensaver away.
  const awake = setInterval(wake, 30000);
  const close = () => {
    clearInterval(awake);
    clearInterval(listening);
    clearTimeout(hideTimer);
    clearTimeout(ended);
    clearTimeout(coverTimer);
    window.removeEventListener('message', onMessage);
    router.setModal(null);
    if (el.parentNode) el.parentNode.removeChild(el);
  };
  const seek = d => { time = Math.max(0, Math.min(duration || Infinity, time + d)); send('seekTo', [time, true]); draw(); };
  router.setModal({
    onKey(action) {
      if (action === 'back' || action === 'stop') { close(); return; }
      if (action === 'enter' && state === -2 && isTizen) { close(); openInApp(id).catch(e => warn('YouTube app failed', e && (e.message || e.name))); return; }
      if (action === 'enter' && muted && state === 1) { sound(); muted = false; }
      else if (action === 'enter' || action === 'playpause') {
        const pause = state === 1 || state === 3;
        if (pause) stopChecking(); // paused by you, not by Chrome refusing the sound
        send(pause ? 'pauseVideo' : 'playVideo');
        if (!pause && muted) sound();
        if (!heard) state = pause ? 2 : 1; // the player isn't reporting: keep our own idea of it
      }
      else if (action === 'play') send('playVideo');
      else if (action === 'pause') { stopChecking(); send('pauseVideo'); }
      else if (action === 'left' || action === 'rw') seek(-SKIP);
      else if (action === 'right' || action === 'ff') seek(SKIP);
      show();
    },
  });
  draw();
  show(true);
}

// cc: the caption language to ask for (plex/recap.js captionsFor), or none.
export async function playYouTube(id, title, { cc = '' } = {}) {
  if (!isTizen) {
    // Called within OK's key press, so Chrome allows the new tab.
    const tab = window.open('https://www.youtube.com/watch?v=' + encodeURIComponent(id), '_blank');
    if (tab) { stopTheme(true); return; }
    warn('YouTube tab blocked, playing here');
    openEmbedded(id, title, new URL('yt.html', location.href).href, cc);
    return;
  }
  try {
    await startService();
  } catch (e) {
    warn('YouTube page service failed, opening the YouTube app', e && (e.message || e.name));
    openInApp(id).catch(x => warn('YouTube app failed', x && (x.message || x.name)));
    return;
  }
  openEmbedded(id, title, LOCAL_PAGE, cc);
}

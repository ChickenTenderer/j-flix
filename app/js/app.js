// Boot: restore the session and go straight to Home when we can; otherwise sign in.
import { trackSettings } from './plex/tracklangs.js';
import { getUser } from './plex/auth.js';
import { onUnauthorized } from './plex/client.js';
import { cachedHomeUsers, loadHomeUsers } from './homeUsers.js';
import { WhosWatchingScreen } from './screens/whoswatching.js';
import { DEV, DEV_HOST, DEV_PLEX_URL, VERSION } from './config.js';
import * as router from './router.js';
import * as seerr from './plex/seerr.js';
import { isTizen, registerKeys } from './platform/tizen.js';
import { session, reconnect, signOut } from './session.js';
import { HomeScreen } from './screens/home.js';
import { PlayerScreen } from './screens/player.js';
import { LoginScreen } from './screens/login.js';
import { initHud } from './ui/hud.js';
import { TopNav } from './ui/topnav.js';
import { h, setText, toggleClass } from './util/dom.js';
import { clockMode } from './util/format.js';
import { getBackgroundMusic, onBackgroundMusic, reopenMusicPlayer, stopBackgroundMusic } from './screens/musicplayer.js';
import { log, warn } from './util/log.js';
import * as nav from './nav.js';
import * as store from './util/store.js';
import { applyTheme } from './ui/theme.js';
import { warm as warmDiscover, warmAwards, warmWatchlist, prefetchActiveWatchlist } from './plex/discover.js';
import { isFast, onEnterDown } from './input.js';
import { readDeepLink } from './platform/preview.js';
import { applyBadgeStyle, applyTextSize, pref, setPref } from './util/prefs.js';
import { initScreensaver, wake, showScreensaver } from './ui/screensaver.js';
import { W, H, SCALE, applyScreenSize } from './util/screen.js';
import { themeState } from './ui/themeMusic.js';
import { shelfFor } from './util/shelves.js';
import { notifyUpdate } from './ui/update.js';
import { connectShared, anySharedOn, setSharedOn, FAKE_ID } from './plex/shared.js';

function goHome() {
  router.reset(HomeScreen());
}

function goLogin() {
  router.reset(LoginScreen({ onDone: start }));
}

onEnterDown(prefetchActiveWatchlist);

// If plex.tv rejects the active account token (e.g. device was removed from
// Authorized Devices), sign out and return to the login screen immediately.
onUnauthorized(token => {
  if (!session.token || session.token === 'lan-dev' || token !== session.token) return;
  warn('plex.tv rejected token (401), signing out');
  signOut();
  goLogin();
});

async function verify() {
  // Home already painted from cache; make sure the saved account token and
  // server connection still work.
  if (session.token && session.token !== 'lan-dev') {
    try {
      await getUser(session.token);
    } catch (e) {
      if (e.status === 401) { signOut(); goLogin(); return; }
    }
  }
  try {
    await session.server.get('/identity');
  } catch (e) {
    if (e.status === 401) { signOut(); goLogin(); return; }
    warn('saved server unreachable, re-resolving', e.message);
    try {
      await reconnect();
      goHome();
    } catch (err) {
      if (err.status === 401) { signOut(); goLogin(); }
    }
  }
}

// The UI is laid out for a W×H screen (1920×1080, or bigger for a smaller
// interface size). Zoom it to fit the window (or the TV's 1920×1080) and
// center it. zoom (not a transform) re-renders text and images at the
// window's real resolution. The TV's screen is always 1920×1080, and its
// innerWidth can't be trusted: while the layout is wider than the viewport
// the browser shrinks the page itself and reports the wider size, which
// read here would undo the zoom (or apply it twice).
function fitWindow() {
  const root = document.documentElement;
  const vw = isTizen ? 1920 : innerWidth;
  const vh = isTizen ? 1080 : innerHeight;
  const s = Math.min(vw / W, vh / H);
  root.style.position = 'relative'; // so the margins below move #app too
  root.style.zoom = s;
  root.style.marginLeft = Math.max(0, (vw - W * s) / 2 / s) + 'px';
  root.style.marginTop = Math.max(0, (vh - H * s) / 2 / s) + 'px';
}

let pickedUser = false; // Who's watching? was shown (or skipped) this launch
let updateLooked = false; // a newer J-FLIX looked for this launch

function start() {
  // A release build installed over a dev build must not inherit its LAN shortcut.
  if (!DEV && session.token === 'lan-dev') {
    signOut();
    store.set('hud', undefined);
  }
  if (DEV && DEV_PLEX_URL && !session.token) {
    // Dev shortcut for servers that allow unauthenticated LAN access.
    store.set('token', 'lan-dev');
    store.set('user', { title: 'LAN (dev)' });
    store.set('server', { uri: DEV_PLEX_URL, token: '', name: 'Plex (LAN dev)', id: 'lan-dev' });
    location.reload();
    return;
  }
  if (session.token && session.server) {
    // Settings → Account → Choose user at start: once per launch, before Home.
    if (pref('pickUserAtStart') && !pickedUser) {
      pickedUser = true;
      const show = users => {
        if (users.length > 1) router.reset(WhosWatchingScreen(users, { onDone: start }));
        else start();
      };
      const cached = cachedHomeUsers();
      const fresh = loadHomeUsers();
      if (cached.length) { show(cached); fresh.catch(() => {}); } // fresher list for next time
      else {
        // Nothing saved yet: ask plex.tv, but don't hold up the start for long.
        const timeout = new Promise(resolve => setTimeout(() => resolve(null), 4000));
        Promise.race([fresh.then(() => cachedHomeUsers(), () => []), timeout]).then(users => show(users || []));
      }
      return;
    }
    pickedUser = true;
    goHome();
    verify();
    // Connect all other reachable servers beside the primary server.
    connectShared().then(() => setTimeout(warmAwards, 4000));
    // Your Plex account's audio and subtitle language, for J-FLIX's own subtitle and caption picks.
    trackSettings().catch(() => {});
    warmWatchlist();
    openDeepLink();
    if (!updateLooked) { updateLooked = true; notifyUpdate(); }
  } else {
    goLogin();
  }
}

// Opened from a tile in the TV's home bar: go to that item (or play it) over Home.
async function openDeepLink() {
  const link = readDeepLink();
  if (!link || !session.server) {
    // Settings → Home → Start on: a library over Home, so Back reaches Home.
    const start = pref('startupSection');
    if (session.server && start === 'explore') nav.openExplore();
    else if (session.server && start && start.key) nav.openLibrary(start);
    else if (session.server && start && start.shelf) {
      // A shelf is per user: another user starts on Home.
      const sh = shelfFor(start.shelf);
      if (sh) nav.openShelf(sh);
    }
    return;
  }
  try {
    const item = await session.server.metadata(link.ratingKey);
    if (link.play) nav.playItem(item); else nav.openItem(item);
  } catch (e) {
    warn('deep link failed', link.ratingKey, e.message);
  }
}

export function boot() {
  applyScreenSize();
  applyTheme();
  applyBadgeStyle();
  applyTextSize();
  warmDiscover(); // plex.tv TLS takes seconds on the TV; open it early
  // Dev builds, and a desktop browser (only ever used to develop J-FLIX).
  if (DEV || !isTizen) window.__ss = { router, session, nav, showScreensaver, themeState, PlayerScreen, seerr, setPref,
    // tools/fakeserver.py as a server shared with you ('' takes it away).
    fakeShared: uri => {
      store.set('devFakeServer', uri || undefined);
      setSharedOn(FAKE_ID, !!uri);
      return connectShared().then(list => list.map(s => s.name + ' ' + s.uri));
    },
    // tools/fakeserver.py --mine as your own server ('' goes back to the real address).
    fakeMine: uri => {
      const saved = store.get('server');
      if (!saved) return 'not signed in';
      saved.realUri = saved.realUri || saved.uri;
      saved.uri = uri || saved.realUri;
      if (!uri) delete saved.realUri;
      store.set('server', saved);
      store.set('homeCache', undefined);
      location.reload();
    } };
  // muteTimeline (no progress or watched state sent) stays set across reloads,
  // so a test can't play a few seconds unmuted before it's set again.
  if (window.__ss) Object.defineProperty(window.__ss, 'muteTimeline', {
    get: () => !!store.get('devMuteTimeline'),
    set: on => store.set('devMuteTimeline', on ? true : undefined),
  });
  log('boot', VERSION, navigator.userAgent);
  registerKeys();
  // On the TV only needed for a smaller interface size.
  if (!isTizen || SCALE !== 1) {
    fitWindow();
    if (!isTizen) window.addEventListener('resize', fitWindow);
  }
  // Global left rail for screens that don't mount their own TopNav (detail,
  // search, settings, person, music, etc.) when Menu bar is set to Left.
  const NO_SIDENAV = { player: 1, musicplayer: 1, login: 1, whoswatching: 1, splash: 1, settings: 1 };
  const appEl = document.getElementById('app');
  const globalSideHost = h('div', 'global-sidenav hidden', appEl);
  let globalSide = null;
  let globalSideActive = false;
  let globalSideFocused = false;
  function setGlobalSideFocus(on) {
    globalSideFocused = on;
    toggleClass(appEl, 'sidenav-focus', on);
    if (globalSide) globalSide.focus(on);
  }
  function syncGlobalSide(screen) {
    setGlobalSideFocus(false);
    const show = !!screen && !NO_SIDENAV[screen.name] && !screen.el.querySelector('.sidenav-rail');
    globalSideActive = show;
    toggleClass(globalSideHost, 'hidden', !show);
    if (!show) return;
    if (!globalSide) { globalSide = TopNav(globalSideHost, { current: '' }); globalSide.load(); }
    globalSide.focus(false);
    globalSide.show();
  }
  // Global mini music widget: top-right, just left of the clock, while music
  // plays in the background. Selectable and clickable to return to the player.
  const NO_MINIMUSIC = { player: 1, musicplayer: 1, login: 1, whoswatching: 1, splash: 1 };
  const miniMusicEl = h('div', 'mini-music hidden', appEl);
  const miniArt = h('img', 'mini-music-art', miniMusicEl);
  miniArt.alt = '';
  const miniText = h('div', 'mini-music-text', miniMusicEl);
  const miniTitle = h('div', 'mini-music-title', miniText);
  const miniArtist = h('div', 'mini-music-artist', miniText);
  const miniEq = h('div', 'mini-music-eq', miniMusicEl);
  h('i', '', miniEq); h('i', '', miniEq); h('i', '', miniEq);
  let miniMusicActive = false;
  let miniMusicFocused = false;
  function setMiniMusicFocus(on) {
    miniMusicFocused = on;
    toggleClass(miniMusicEl, 'focus', on);
    toggleClass(appEl, 'minimusic-focus', on);
  }
  function syncMiniMusic(screen) {
    const cur = screen !== undefined ? screen : router.top();
    const bg = getBackgroundMusic();
    const show = !!bg && !!cur && !NO_MINIMUSIC[cur.name];
    miniMusicActive = show;
    toggleClass(miniMusicEl, 'hidden', !show);
    if (!show) { setMiniMusicFocus(false); return; }
    toggleClass(miniMusicEl, 'no-clock', clockMode() === 'off');
    const bar = cur.el.querySelector('.topbar');
    toggleClass(appEl, 'topbar-open', pref('menuBar') !== 'left' && !!bar && (!bar.classList.contains('topbar-drawer') || bar.classList.contains('open')));
    toggleClass(miniMusicEl, 'paused', !bg.playing);
    if (bg.thumb) miniArt.src = bg.thumb;
    setText(miniTitle, bg.title || 'Now Playing');
    setText(miniArtist, bg.artist || '');
  }
  miniMusicEl.addEventListener('click', () => {
    if (!miniMusicActive) return;
    setMiniMusicFocus(false);
    reopenMusicPlayer();
  });
  onBackgroundMusic(() => syncMiniMusic());

  // From the top bar, which keeps every key to itself: ▶ past its last entry,
  // or ▲. Not a held key: that only means the bar, or its end.
  function leavesTopBar(action) {
    const bar = appEl.querySelector('.topbar.open');
    if (!bar || isFast()) return false;
    return action === 'up' || action === 'right' && !!bar.querySelector('.nav-item.focus:last-child');
  }

  function onGlobalKey(action) {
    if (globalSideActive && globalSide && pref('menuBar') !== 'left' && action === 'up') {
      setGlobalSideFocus(true);
      return true;
    }
    if (miniMusicActive && (action === 'up' || action === 'right')) {
      setMiniMusicFocus(true);
      return true;
    }
    if (!globalSideActive || !globalSide) return false;
    if (action === 'left' && pref('menuBar') === 'left') {
      setGlobalSideFocus(true);
      return true;
    }
    return false;
  }
  router.init(appEl, onGlobalKey);
  router.onReveal(screen => { syncGlobalSide(screen); syncMiniMusic(screen); });
  router.setKeyGuard(action => {
    if (wake(action)) return true;
    if (miniMusicActive && miniMusicFocused && !router.hasModal()) {
      if (action === 'enter') { setMiniMusicFocus(false); reopenMusicPlayer(); return true; }
      if (action === 'stop') { setMiniMusicFocus(false); stopBackgroundMusic(); return true; }
      if (action === 'down' || action === 'left' || action === 'back') { setMiniMusicFocus(false); return true; }
      return true;
    }
    if (miniMusicActive && !router.hasModal() && leavesTopBar(action)) { setMiniMusicFocus(true); return true; }
    if (globalSideActive && globalSideFocused && globalSide && !router.hasModal()) {
      if (globalSide.onKey(action)) return true;
      setGlobalSideFocus(false);
      return action === 'right' || action === 'down' || action === 'back'; // Back / Down only closes the bar
    }
    return false;
  });
  initScreensaver();
  initHud(() => (router.top() && router.top().name) || '');
  window.addEventListener('jflix:restart', start);
  // A home-bar tile chosen while the app was running in the background.
  window.addEventListener('appcontrol', () => {
    if (!session.token || !session.server) return;
    goHome();
    openDeepLink();
  });
  // Dev builds only; release builds don't ship js/dev/.
  if (DEV && DEV_HOST) import('./dev/remote.js').then(m => m.startDevRemote());
  const SPLASH_VOL = { quiet: 0.25, normal: 0.56, loud: 1 };
  let splashPlaying = false;
  function playSplash(splash, onReadyToBoot) {
    let booted = false;
    const bootApp = () => {
      if (booted || !onReadyToBoot) return;
      booted = true;
      onReadyToBoot();
    };
    if (!splash || splashPlaying) { bootApp(); return; }
    splashPlaying = true;
    const vid = splash.querySelector('.splash-video');
    let dismissed = false;
    let fallbackTimer = 0;
    let bootTimer = 0;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      splashPlaying = false;
      clearTimeout(fallbackTimer);
      clearTimeout(bootTimer);
      bootApp();
      splash.classList.add('gone');
      setTimeout(() => {
        if (vid) { vid.pause(); vid.removeAttribute('src'); vid.load(); }
        if (splash.parentNode) splash.parentNode.removeChild(splash);
      }, 400);
    };
    if (!vid) {
      bootApp();
      setTimeout(dismiss, 900);
      return;
    }
    const vol = pref('uiSoundsMode') === 'none' ? 0 : (SPLASH_VOL[pref('uiSounds')] || SPLASH_VOL.normal);
    vid.muted = !vol;
    if (vol) vid.volume = vol;
    vid.playsInline = true;
    const tryPlay = () => {
      if (dismissed || !vid.paused) return;
      const p = vid.play();
      if (p && p.catch) p.catch(e => {
        // Desktop browsers may block unmuted autoplay; retry muted.
        if (!vid.muted) {
          vid.muted = true;
          const p2 = vid.play();
          if (p2 && p2.catch) p2.catch(err => warn('splash play failed', err && err.message));
        } else {
          warn('splash play failed', e && e.message);
        }
      });
    };
    // Start Home's boot (its Plex fetches and row building) once the video is
    // actually playing: the intro is a hardware-decoded video, so this doesn't
    // stall the first frame, and the data arrives during the rest of the splash.
    vid.addEventListener('playing', () => {
      clearTimeout(bootTimer);
      bootTimer = setTimeout(bootApp, 50);
    }, { once: true });
    vid.addEventListener('loadeddata', tryPlay, { once: true });
    vid.addEventListener('canplay', tryPlay, { once: true });
    vid.addEventListener('ended', dismiss, { once: true });
    vid.addEventListener('error', () => {
      warn('splash video error', vid.error && vid.error.code);
      dismiss();
    }, { once: true });
    bootTimer = setTimeout(bootApp, 2200);
    fallbackTimer = setTimeout(dismiss, 4500);
    if (vid.readyState === 0) vid.load();
    tryPlay();
  }
  playSplash(document.getElementById('splash'), start);
}

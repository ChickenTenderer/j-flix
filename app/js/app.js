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
import { h, toggleClass } from './util/dom.js';
import { log, warn } from './util/log.js';
import * as nav from './nav.js';
import * as store from './util/store.js';
import { applyTheme } from './ui/theme.js';
import { warm as warmDiscover, warmAwards, warmWatchlist, prefetchActiveWatchlist } from './plex/discover.js';
import { onEnterDown } from './input.js';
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
  function syncGlobalSide(screen) {
    globalSideFocused = false;
    const show = pref('menuBar') === 'left' && !!screen && !NO_SIDENAV[screen.name] && !screen.el.querySelector('.sidenav-rail');
    globalSideActive = show;
    toggleClass(globalSideHost, 'hidden', !show);
    if (!show) { if (globalSide) globalSide.focus(false); return; }
    if (!globalSide) { globalSide = TopNav(globalSideHost, { current: '' }); globalSide.load(); }
    globalSide.focus(false);
    globalSide.show();
  }
  function onGlobalKey(action) {
    if (!globalSideActive || !globalSide) return false;
    if (action === 'left') {
      globalSideFocused = true;
      globalSide.focus(true);
      return true;
    }
    return false;
  }
  router.init(appEl, onGlobalKey);
  router.onReveal(syncGlobalSide);
  router.setKeyGuard(action => {
    if (wake(action)) return true;
    if (globalSideActive && globalSideFocused && globalSide) {
      if (globalSide.onKey(action)) return true;
      globalSideFocused = false;
      globalSide.focus(false);
      return action === 'right';
    }
    return false;
  });
  initScreensaver();
  initHud(() => (router.top() && router.top().name) || '');
  window.addEventListener('jflix:restart', start);
  // A home-bar tile chosen while the app is already running.
  window.addEventListener('appcontrol', () => {
    if (!session.token || !session.server) return;
    goHome();
    openDeepLink();
  });
  // Dev builds only; release builds don't ship js/dev/.
  if (DEV && DEV_HOST) import('./dev/remote.js').then(m => m.startDevRemote());
  start();
  const splash = document.getElementById('splash');
  if (splash) {
    const dismiss = () => {
      splash.classList.add('gone');
      setTimeout(() => splash.parentNode && splash.parentNode.removeChild(splash), 400);
    };
    // Start the animation after fitWindow() and goHome() have laid out, so
    // the logo doesn't snap into place or lose its first frames to boot work.
    if (pref('startupAnimation')) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        splash.classList.add('play');
        setTimeout(dismiss, 2000);
      }));
    } else {
      setTimeout(dismiss, 500);
    }
  }
}

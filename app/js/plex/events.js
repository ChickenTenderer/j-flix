// Live library updates. The server pushes events over a server-sent-events
// stream; a finished library scan (activity type library.update.section,
// event "ended") means new or changed media, so Home and the library grids
// refresh within seconds instead of waiting for their timer. The stream also
// carries thousands of per-item scan-progress messages, which are ignored.
// The timers in Home and Library stay as the fallback if the stream is down.
// Timeline events say when a title's details finished changing (artwork
// picked, a match fixed, details edited): pages showing it load it again.
import { session } from '../session.js';
import { pref } from '../util/prefs.js';
import { log, warn } from '../util/log.js';

const listeners = new Set();
const titleListeners = new Set();
const wanted = () => listeners.size + titleListeners.size > 0;
let source = null;
let sourceFor = '';
let retryTimer = 0;
let settleTimer = 0;
let retryMs = 5000;
let sections = new Set();

function close() {
  clearTimeout(retryTimer);
  if (source) { source.close(); source = null; }
}

function connect() {
  close();
  const server = session.server;
  if (!server || !wanted() || document.hidden || typeof EventSource === 'undefined') return;
  sourceFor = server.id;
  try {
    source = new EventSource(server.url('/:/eventsource/notifications', { filters: 'activity,timeline' }));
  } catch (e) {
    warn('live updates unavailable', e.message);
    return;
  }
  source.onopen = () => { retryMs = 5000; log('live updates connected'); };
  source.addEventListener('activity', e => {
    try {
      const a = JSON.parse(e.data).ActivityNotification;
      if (a && a.event === 'ended' && a.Activity && a.Activity.type === 'library.update.section') {
        log('scan finished, section', a.Activity.Context && a.Activity.Context.librarySectionID);
        changed(a.Activity.Context && a.Activity.Context.librarySectionID);
      }
    } catch (err) { /* not a message we understand */ }
  });
  source.addEventListener('timeline', e => {
    try {
      const root = JSON.parse(e.data);
      const any = root.TimelineEntry || (root.NotificationContainer || {}).TimelineEntry;
      // 5: done; 1 movie, 2 show, 3 season, 4 episode.
      (Array.isArray(any) ? any : any ? [any] : []).forEach(t => {
        if (t.state === 5 && t.type >= 1 && t.type <= 4 && t.itemID != null) titleChanged(String(t.itemID));
      });
    } catch (err) { /* not a message we understand */ }
  });
  // The browser retries by itself while the connection is merely lost; if it
  // gave up (server restarted, bad reply), start over after a pause.
  source.onerror = () => {
    if (!source || source.readyState !== 2) return;
    close();
    retryTimer = setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, 120000);
  };
}

// A scan can end for several sections in a row: tell the screens once.
function changed(sectionId) {
  if (!pref('homeRefresh')) return; // Settings → Home → Auto-refresh: "Only when opened"
  if (sectionId != null) sections.add(String(sectionId));
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    const ids = sections; sections = new Set();
    listeners.forEach(fn => { try { fn(ids); } catch (e) { warn('live update handler failed', e.message); } });
  }, 1500);
}

// Scans send timeline events by the thousand: gathered, and passed on 1.2 s
// after the last, or at most every 6 s while they keep coming.
let titles = new Set();
let titleTimer = 0;
let titlesSince = 0;
function titleChanged(id) {
  if (!pref('homeRefresh')) return;
  // Ignore Plex's echo timeline event for artwork we just changed in-place.
  if (session.server && Date.now() - session.server.artworkVersion(id) < 15000) return;
  titles.add(id);
  if (!titlesSince) titlesSince = Date.now();
  clearTimeout(titleTimer);
  titleTimer = setTimeout(() => {
    const ids = titles; titles = new Set(); titlesSince = 0;
    titleListeners.forEach(fn => { try { fn(ids); } catch (e) { warn('title update handler failed', e.message); } });
  }, Date.now() - titlesSince > 6000 ? 0 : 1200);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) close();
  else if (wanted()) connect();
});

// fn(Set of ratingKeys whose details changed). Returns an unsubscribe.
export function onTitleChange(fn) {
  titleListeners.add(fn);
  if (!source || (session.server && session.server.id !== sourceFor)) connect();
  return () => {
    titleListeners.delete(fn);
    if (!wanted()) close();
  };
}

// fn(Set of section ids that changed; may be empty). Returns an unsubscribe.
export function onLibraryChange(fn) {
  listeners.add(fn);
  if (!source || (session.server && session.server.id !== sourceFor)) connect();
  return () => {
    listeners.delete(fn);
    if (!wanted()) close();
  };
}

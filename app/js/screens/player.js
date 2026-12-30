// Playback. Direct play whenever the TV can decode the file (hardware, zero
// server load); otherwise ask Plex for HLS with the video passed through and
// only the audio/container converted. Seeking previews locally and only
// commits once the user stops pressing, because AVPlay seeks are slow.
import { DEV } from '../config.js';
import { recordWatch } from '../ui/support.js';
import { h, setText, setTransform, toggleClass, fitText } from '../util/dom.js';
import { createPlayer } from '../platform/player.js';
import { setScreenSaver, supports4K } from '../platform/tizen.js';
import { session, serverOf } from '../session.js';
import { copiesOf } from '../plex/shared.js';
import { clock, episodeLabel, timeOfDay, uuid } from '../util/format.js';
import { CONVERT, streamLimit, connectionKind, rungsFor, originalLabel, convertCap } from '../util/quality.js';
import * as icons from '../ui/icons.js';
import { showLogo } from '../ui/logo.js';
import { applySleeve, SLEEVES } from '../ui/sleeve.js';
import { clearLogo } from './home.js';
import * as router from '../router.js';
import { log, warn, error } from '../util/log.js';
import { parseSubtitles, AssReader, assTags, CueTrack, cleanSubtitle } from '../player/subtitles.js';
import { SUB_SIZES, SUB_COLOURS, SUB_POSITIONS, SUB_BACKS, SUB_BACK_CLASS, SUB_FONTS, SUB_WEIGHTS, loadSubStyle, saveSubStyle } from '../player/substyle.js';
import * as store from '../util/store.js';
import { pref, setPref, overChannelLimit, AUDIO_CHANNELS } from '../util/prefs.js';
import { showFileInfo } from '../ui/fileinfo.js';
import { spoiler, spoilerPicture, spoilerBlur, episodeTitle } from '../ui/tile.js';
import { W } from '../util/screen.js';
import { stopTheme } from '../ui/themeMusic.js';
import { stopBackgroundMusic } from './musicplayer.js';
import { lastKeyAt } from '../ui/screensaver.js';
import { PersonScreen } from './person.js';
import { showMenu, relabel } from '../ui/menu.js';
import { introDbMarkers } from '../plex/introdb.js';
import { applyTrackChoice, recordChoice, resolveTracks, sameLang, showTracks, isForced } from '../player/tracks.js';
import { cachedTrackSettings } from '../plex/tracklangs.js';
import { PictureSubs, embeddedSource, sidecarSource } from '../player/picturesubs.js';
import { TextSubs, openTextTrack } from '../player/mkvtext.js';
import { skipMode } from '../player/showskip.js';
import { onWatchlist, setWatchlisted, isWatchlistedCached } from '../plex/discover.js';
import { getRewatch, setRewatch, clearRewatch } from '../util/rewatch.js';

// What Samsung TVs (Tizen 6.0+) decode natively. No DTS on 2018+ models.
const DIRECT = {
  container: { mp4: 1, m4v: 1, mov: 1, mkv: 1, webm: 1, ts: 1, mpegts: 1, avi: 1 },
  video: { h264: 1, hevc: 1, vp9: 1, av1: 1, mpeg4: 1, mpeg2video: 1, vc1: 1 },
  audio: { aac: 1, ac3: 1, eac3: 1, mp3: 1, mp2: 1, flac: 1, opus: 1, vorbis: 1, pcm: 1 },
};
// The cap for burning subtitles into 4K (see openStream).
const BURN_4K = { kbps: 20000, resolution: '1920x1080' };

// What Plex's transcode decision does with the video: 'copy' or 'transcode'.
function videoDecision(decision) {
  const md = ((decision.MediaContainer || {}).Metadata || [])[0];
  const p = md && md.Media && md.Media[0] && md.Media[0].Part && md.Media[0].Part[0];
  const v = p && (p.Stream || []).find(s => s.streamType === 1);
  return v ? v.decision : '';
}

const TEXT_SUBS = { srt: 1, subrip: 1, ass: 1, ssa: 1, mov_text: 1, vtt: 1, webvtt: 1, smi: 1 };

// Names for subtitle search languages that may not appear among the file's own streams.
const LANGUAGES = {
  en: 'English', sv: 'Swedish', no: 'Norwegian', nb: 'Norwegian', da: 'Danish', fi: 'Finnish',
  de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', nl: 'Dutch', pt: 'Portuguese', pl: 'Polish',
};
const PANEL_ROWS = 16;

const SYNC_STEP = 250;

const OSD_HIDE_MS = 4000;
const SEEK_COMMIT_MS = 900;
const TIMELINE_MS = 10000;

// Passout protection by episodes: how many autoplayed in a row since the
// last key press. Lives here because autoplay replaces the player screen.
let autoRun = { count: 0, keyAt: -1 };

// Marker types the player offers to skip, with the setting for each.
// The file's gone from the server though Plex still lists it.
const MISSING_FILE = 'The file is missing on the server. Plex still lists it, but it may have been replaced or deleted; a library scan or emptying the trash will tidy it up.';
const MARKER_PREFS = { intro: 'introSkip', credits: 'credits', recap: 'recapSkip', commercial: 'adSkip' };
// No credits mark: the up-next card this long before the end.
const UPNEXT_LEAD = 30000;
const SKIP_LABELS = { intro: 'Skip Intro', credits: 'Skip Credits', recap: 'Skip Recap', commercial: 'Skip Ad' };

function streamsOf(part, type) {
  return (part && part.Stream || []).filter(s => s.streamType === type);
}

function isEmbeddedText(sub) {
  return !!sub && sub.index != null && !sub.key && !!TEXT_SUBS[sub.codec];
}

// External .srt/.ass/.vtt files: we fetch and draw these ourselves.
function isSidecarText(sub) {
  return !!sub && !!sub.key && !!TEXT_SUBS[sub.codec];
}

// Picture subtitles: PGS or VobSub inside an MKV, or a DVD's .idx/.sub pair
// beside the video. J-FLIX reads them from the files and draws them itself
// (player/picturesubs.js), so Plex never re-encodes the picture for them.
// Ones that turn out unreadable (an MKV track not in the file's index) are
// burned in by Plex as before; `unreadable` remembers them for this session.
const unreadable = new Set();
function isPicture(sub, media) {
  if (!sub || !media || unreadable.has(sub.id)) return false;
  if (sub.key) return sub.codec === 'idx';
  return (sub.codec === 'pgs' || sub.codec === 'vobsub') && media.container === 'mkv';
}

// Text inside an MKV: read from the file and drawn by J-FLIX (mkvtext.js), so
// neither the TV's text layer nor Plex's conversion draws it. An unreadable
// one (in `unreadable`) goes back to the TV's or Plex's own, as before.
const FILE_TEXT = { srt: 1, subrip: 1, ass: 1, ssa: 1 };
function isFileText(sub, media) {
  return !!sub && !!media && media.container === 'mkv' && isEmbeddedText(sub) && !!FILE_TEXT[sub.codec] && !unreadable.has(sub.id);
}

// Byte ranges of a file on the server (for picture subtitles). Refuses a
// whole-file answer rather than downloading a film.
function rangeReader(server, key) {
  const url = server.url(key);
  return async (start, end) => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const res = await fetch(url, { headers: { Range: 'bytes=' + start + '-' + (end - 1) }, signal: ctrl ? ctrl.signal : undefined });
    if (res.status !== 206) {
      if (ctrl) ctrl.abort();
      throw new Error('range request answered ' + res.status);
    }
    return new Uint8Array(await res.arrayBuffer());
  };
}

// A whole file fetched once, readable as ranges while it arrives: for a DVD
// .sub, as Plex's answers to range requests there carry two Content-Length
// headers, which the TV's browser refuses. Too big a file fails instead.
const SUB_FILE_MAX = 64 * 1024 * 1024;
function wholeFileReader(server, key) {
  let data = null;
  let have = 0;
  let done = false;
  let failure = null;
  let waiting = [];
  const settle = () => {
    waiting = waiting.filter(w => {
      if (failure) { w.reject(failure); return false; }
      if (data && (have >= w.end || done)) { w.resolve(data.slice(w.start, Math.min(w.end, have))); return false; }
      return true;
    });
  };
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  fetch(server.url(key), { signal: ctrl ? ctrl.signal : undefined }).then(async res => {
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    // Plex gzips these for a browser, so Content-Length is the packed size: grow as it comes.
    data = new Uint8Array(Math.max(1 << 20, Number(res.headers.get('Content-Length')) || 0));
    const reader = res.body.getReader();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (have + chunk.value.length > data.length) {
        if (have + chunk.value.length > SUB_FILE_MAX) throw new Error('file too big');
        const bigger = new Uint8Array(Math.min(SUB_FILE_MAX, Math.max(data.length * 2, have + chunk.value.length)));
        bigger.set(data.subarray(0, have));
        data = bigger;
      }
      data.set(chunk.value, have);
      have += chunk.value.length;
      settle();
    }
    data = data.subarray(0, have);
    done = true;
    settle();
  }).catch(e => { failure = e; settle(); });
  const read = (start, end) => new Promise((resolve, reject) => { waiting.push({ start, end, resolve, reject }); settle(); });
  read.abort = () => { if (ctrl) ctrl.abort(); };
  return read;
}

function subtitleLabel(s) {
  const base = s.displayTitle && s.displayTitle !== 'Unknown' ? s.displayTitle : (s.language || '');
  const has = w => w && base.toLowerCase().indexOf(w.toLowerCase()) !== -1;
  const parts = [base || 'Subtitle'];
  if (s.title && !has(s.title)) parts.push(s.title);
  if (s.forced && !has('forced')) parts.push('Forced');
  if (s.hearingImpaired && !has('sdh')) parts.push('SDH');
  const codec = (s.codec || '').toUpperCase();
  if (codec && !has(codec)) parts.push(codec);
  if (s.key) parts.push('External');
  return parts.join(' · ');
}

// queue: what plays after this (shuffle), instead of the next episode.
// mediaIndex: which version of the first item to play (Play version…).
// preroll: { list, index, feature, mediaIndex }: a trailer (or the server's
// pre-roll video) before the movie (Settings → Playback → Cinema trailers).
// afterTrailers: the movie after its trailers (they're not fetched again).
export function PlayerScreen(initial, { offset = null, queue = [], mediaIndex = 0, preroll = null, afterTrailers = false, watchlistId = null } = {}) {
  const el = h('div', 'screen player');
  const stage = h('div', 'player-stage', el);
  const sleeve = h('div', 'sleeve', el);
  applySleeve(sleeve, pref('sleeves') ? pref('sleeve') : 'off');
  const subs = h('div', 'subs', el);
  const subsText = h('span', 'subs-text', subs);
  // Lines the file places itself (ASS \an / \pos, an SRT {\an8}, WebVTT line/position).
  const subsPlaced = h('div', 'subs-placed', el);
  const pictureSubs = PictureSubs(el, reason => pictureFailed(reason));
  let pictureTimer = 0;
  const textSubs = TextSubs(lines => showCues(lines), reason => textFailed(reason));
  let textTimer = 0;
  const spinner = h('div', 'spinner', el);
  if (preroll) {
    const n = preroll.list.length > 1 ? ' ' + (preroll.index + 1) + ' of ' + preroll.list.length : '';
    h('div', 'preroll-badge', el).textContent = (initial.subtype === 'trailer' || initial.extraType === 1 ? 'Trailer' : 'Before the movie') + n + '   ·   Back skips to the movie';
  }
  const pauseBig = h('div', 'pause-big', el);
  pauseBig.innerHTML = icons.pause;

  const osd = h('div', 'osd', el);
  const osdTop = h('div', 'osd-top', osd);
  // Settings → Playback → When paused: the poster next to the title, or the
  // title's logo in its place, and the summary under it.
  const osdPoster = h('img', 'osd-poster', osdTop);
  osdPoster.alt = '';
  const osdText = h('div', 'osd-text', osdTop);
  const osdLogo = h('img', 'osd-logo', osdText);
  osdLogo.alt = '';
  osdLogo.style.display = 'none';
  const osdTitle = h('div', 'osd-title', osdText);
  const osdSub = h('div', 'osd-sub', osdText);
  const osdSummary = h('div', 'osd-summary', osdText);
  // Settings → Playback → Cast when paused: who's starring, under the title
  // while paused; ▲ from the seek bar focuses a face, OK
  // opens their page.
  const osdCast = h('div', 'osd-cast', osdText);
  const osdClockBox = h('div', 'osd-clock-box', osdTop);
  const osdClock = h('div', 'osd-clock', osdClockBox);
  const tInfo = h('div', 'osd-info', osdClockBox);
  const osdBottom = h('div', 'osd-bottom', osd);
  const bar = h('div', 'osd-bar', osdBottom);
  const barFill = h('div', 'osd-fill', bar);
  const knob = h('div', 'osd-knob', bar);
  const seekLabel = h('div', 'osd-seek', knob);
  const seekThumb = h('img', 'osd-thumb', knob);
  seekThumb.alt = '';
  seekThumb.onload = () => toggleClass(seekThumb, 'on', true);
  const times = h('div', 'osd-times', osdBottom);
  const tNow = h('span', 'osd-now', times);
  const tLeft = h('span', 'osd-left', times);
  // The control row under the seek bar; ▼ reaches it, and ▼ again opens
  // Chapters. Audio & Subtitles sit at the left, jumps and play/pause in the
  // middle, queue and Options at the right.
  const back = pref('skipBack');
  const forward = pref('skipForward');
  // Skip intro / credits / recaps: the show's own choice (its menu → Skipping…),
  // else Settings → Playback's; commercials always Settings'.
  const markerMode = type => (type === 'commercial' ? pref(MARKER_PREFS[type]) : skipMode(item, type));
  let watchlisted = watchlistId ? !!isWatchlistedCached(watchlistId) : false;
  let wlBusy = false;
  const CONTROLS = [
    { group: 'left', pill: true, icon: icons.bookmark, label: 'Add to Watchlist', name: 'Watchlist', hidden: !watchlistId, run: () => toggleWatchlist() },
    { group: 'mid', skip: true, icon: icons.skip(-1, back), run: () => jumpBy(-back * 1000) },
    { group: 'mid', pause: true, run: () => togglePause() },
    { group: 'mid', skip: true, icon: icons.skip(1, forward), run: () => jumpBy(forward * 1000) },
    { group: 'right', icon: icons.list, name: 'Play queue', run: () => openQueue(), hidden: true },
    { group: 'right', icon: icons.audio, name: 'Audio', run: () => openAudio() },
    { group: 'right', icon: icons.subtitles, name: 'Subtitles', run: () => openSubtitles() },
    { group: 'right', icon: icons.gear, name: 'Options', run: () => openOptions() },
  ];
  const PLAY_CTL = CONTROLS.findIndex(c => c.pause);
  const controls = h('div', 'osd-controls', osdBottom);
  const chaptersHint = h('div', 'osd-chapters-hint hidden', osdBottom);
  chaptersHint.innerHTML = '<span>Chapters</span><span class="osd-chapters-arrow">▼</span>';
  const groups = {};
  ['left', 'mid', 'right'].forEach(g => { groups[g] = h('div', 'osd-ctl-' + g, controls); });
  const osdTags = h('div', 'osd-tags hidden', groups.left);
  const ctlEls = CONTROLS.map(c => {
    const b = h('div', 'osd-ctl', groups[c.group]);
    toggleClass(b, 'osd-ctl-skip', !!c.skip);
    toggleClass(b, 'osd-ctl-pill', !!c.pill);
    if (c.icon) b.innerHTML = c.icon;
    if (c.label) h('span', '', b).textContent = c.label;
    toggleClass(b, 'hidden', !!c.hidden);
    return b;
  });
  const WL_CTL = CONTROLS.findIndex(c => c.name === 'Watchlist');
  function paintWatchlist() {
    if (!watchlistId) return;
    const b = ctlEls[WL_CTL];
    b.innerHTML = watchlisted ? icons.bookmarkFilled : icons.bookmark;
    h('span', '', b).textContent = watchlisted ? 'In Watchlist' : 'Add to Watchlist';
  }
  function toggleWatchlist() {
    if (!watchlistId || wlBusy) return;
    wlBusy = true;
    const next = !watchlisted;
    setWatchlisted(watchlistId, next).then(() => {
      if (!alive) return;
      watchlisted = next;
      paintWatchlist();
    }, e => error('watchlist failed', e)).finally(() => { wlBusy = false; });
  }
  if (watchlistId) {
    paintWatchlist();
    if (isWatchlistedCached(watchlistId) == null) {
      onWatchlist(watchlistId).then(on => { if (alive) { watchlisted = !!on; paintWatchlist(); } }, () => {});
    }
  }
  const QUEUE_CTL = CONTROLS.findIndex(c => c.name === 'Play queue');
  const AUDIO_CTL = CONTROLS.findIndex(c => c.name === 'Audio');
  const SUB_CTL = CONTROLS.findIndex(c => c.name === 'Subtitles');
  const OPT_CTL = CONTROLS.findIndex(c => c.name === 'Options');
  // Chapter marks on the seek bar (under the knob), and the chapter strip.
  const ticks = h('div', 'osd-ticks');
  bar.insertBefore(ticks, knob);
  // Intro, recap, credits and ads as shaded stretches of the bar (under the knob).
  const marks = h('div', 'osd-marks');
  bar.insertBefore(marks, knob);
  const chapterStrip = h('div', 'chapters hidden', el);
  const chapterTrack = h('div', 'chapters-track', chapterStrip);
  h('div', 'strip-title', chapterStrip).textContent = 'Chapters';
  // Play queue: what plays after this, in the same kind of strip.
  const queueStrip = h('div', 'chapters hidden', el);
  const queueTrack = h('div', 'chapters-track', queueStrip);
  h('div', 'strip-title', queueStrip).textContent = 'Play queue';

  const panel = h('div', 'tracks hidden', el);
  const upnext = h('div', 'upnext hidden', el);
  const skipBtn = h('div', 'skip hidden', el);
  const errorEl = h('div', 'player-error hidden', el);
  // Stopped from the server (Plex dashboard → Stop): its own card, with the
  // owner's message. Only OK, Back and Stop work then, and all three leave.
  const stoppedEl = h('div', 'player-error player-stopped hidden', el);
  let stoppedByServer = false;
  const infoEl = h('div', 'playback-info hidden', el);
  let infoTimer = 0;

  let item = initial;
  // What's playing comes from its own server: progress, conversions and
  // pictures all go there.
  const srv = () => serverOf(item);
  let media = null;
  let mediaIdx = 0;         // which of the item's versions `media` is
  let part = null;
  let partStart = 0;        // stacked movies: where this part starts in the whole title
  // The server's full record (markers, chapters, whether each file is still
  // there): asked for as the player starts. A title that came with its
  // streams plays without waiting for it; fullRec is what it found when it lands.
  let fullDone = true;      // nothing pending (set false when the record is asked for)
  let fullRec = null;
  let introDbPending = false; // IntroDB asked for marks Plex hasn't got
  let fullSettled = null;
  let mode = 'direct';
  let triedFallback = false;
  let retriedHls = false;   // one retry for a converted stream that didn't load
  let openGen = 0;          // bumped per open(); a superseded one stops quietly
  let burned;               // while Plex transcodes: the subtitle burned in, or null; undefined otherwise
  let base = 0;             // HLS restarts at an offset; AVPlay time is relative to it
  let position = offset || 0;
  let duration = initial.duration || 0;
  let paused = false;
  let started = false;
  let alive = true;
  let audioStream = null;
  let subStream = null;
  let seekTarget = null;
  let seekCount = 0;
  let lastSeekAt = 0;
  let seekTimer = 0;
  let osdTimer = 0;
  let pauseBadgeTimer = 0;
  let clockTimer = 0;
  let timelineTimer = 0;
  let subTimer = 0;
  let lastText = 0;
  let upnextTimer = 0;
  let nextItem = null;
  let cueTrack = null;
  let cueTimer = 0;
  let cueFor = null;
  let markers = [];
  let chapters = [];
  let chapterIndex = 0;
  let chapterTiles = [];
  let skipFor = null;
  let ctlIndex = -1;        // focused OSD control, -1 = the seek bar
  let quality = pref('quality'); // this video's; Options changes it without touching the setting
  let convertKbps;          // what Convert automatically settled on: a cap, or 0 for the original
  let subDelay = 0;         // ms, positive = subtitles later
  const subStyle = loadSubStyle();
  const playSession = uuid();

  const listener = {
    onTime(ms) {
      if (!started) return;
      position = base + ms;
      if (rewind && position >= rewind.until) endRewindSubs();
      if (seekTarget == null) {
        renderProgress(position);
        updateSkip(position);
      }
    },
    onBuffering(on) { toggleClass(spinner, 'on', on); },
    onEnd() { partEnded(); },
    onError(msg) { failed(msg); },
    onSubtitle(text, ms) {
      // AVPlay can go on reporting the file's own text after a seek, with
      // subtitles off or while J-FLIX draws them itself.
      if (!isEmbeddedText(subStream) || isFileText(subStream, media)) return;
      clearTimeout(subTimer);
      // The TV's own text may still carry ASS tags ({\an8}…): those place the line.
      const tags = assTags(text);
      const line = cleanSubtitle(text).trim();
      showCues(line ? [{ text: line, place: tags.place, colour: tags.colour }] : []);
      if (ms > 0) subTimer = setTimeout(clearSubs, ms);
    },
  };
  let player = createPlayer(stage, listener);

  // --- OSD --------------------------------------------------------------

  const long = () => duration >= 3600000;

  function renderProgress(ms) {
    const p = duration ? Math.max(0, Math.min(1, ms / duration)) : 0;
    setTransform(barFill, 'scaleX(' + p.toFixed(4) + ')');
    setTransform(knob, 'translateX(' + Math.round(p * (W - 204)) + 'px)');
    // The seek label slides from left-aligned at the start to right-aligned at
    // the end, so a long one (time · chapter) never runs off the screen.
    if (seekTarget != null) setTransform(seekLabel, 'translateX(' + (-p * 100).toFixed(1) + '%)');
    const now = Date.now();
    if (now - lastText > 900 || seekTarget != null) {
      lastText = now;
      setText(tNow, clock(ms, long()));
      setText(tLeft, '−' + clock(duration - ms, long()));
      setText(tInfo, endsText(ms));
    }
  }

  // When the final credits start (Settings → Playback → End time), or the end
  // of the file when there's no mark for them or they've begun. Nothing until
  // the marks are in, rather than one time that then jumps to the other.
  function endsText(ms) {
    const at = t => timeOfDay(new Date(Date.now() + (t - ms)));
    if (pref('endsAt') === 'credits') {
      const own = (fullRec && fullRec.ratingKey === item.ratingKey ? fullRec : item).Marker || [];
      const credits = markers.concat(own).filter(m => m.type === 'credits' && m.endTimeOffset >= duration - 60000);
      const next = credits.find(m => m.startTimeOffset > ms);
      if (next) return 'Credits roll at ' + at(next.startTimeOffset);
      if (!credits.length && (!fullDone || introDbPending)) return '';
    }
    return 'Ends at ' + at(duration);
  }

  function showOsd(sticky) {
    toggleClass(el, 'osd-on', true);
    toggleClass(document.documentElement, 'osd-up', true); // menus over it don't dim the picture again
    setText(osdClock, timeOfDay(new Date()));
    renderControls();
    renderTags();
    clearTimeout(osdTimer);
    if (!sticky && !paused) osdTimer = setTimeout(hideOsd, OSD_HIDE_MS);
  }
  setText(osdClock, timeOfDay(new Date()));
  // Paused, no time updates come: the end time moves on with the clock.
  clockTimer = setInterval(() => {
    setText(osdClock, timeOfDay(new Date()));
    if (started && seekTarget == null) setText(tInfo, endsText(position));
  }, 5000);

  function hideOsd() {
    clearTimeout(osdTimer);
    toggleClass(el, 'osd-on', false);
    toggleClass(document.documentElement, 'osd-up', false);
    ctlIndex = -1;
    renderControls();
  }

  function renderControls() {
    ctlEls.forEach((c, i) => toggleClass(c, 'focus', i === ctlIndex));
    toggleClass(bar, 'focus', ctlIndex < 0 && castIndex < 0);
    const icon = paused ? icons.play : icons.pause;
    const pe = ctlEls[PLAY_CTL];
    if (pe._icon !== icon) { pe._icon = icon; pe.innerHTML = icon; }
  }

  // --- Subtitle look and sync --------------------------------------------

  let shownCues = [];
  let shownKey = '';
  let subPreview = false;
  function applySubStyle() {
    subs.style.fontSize = SUB_SIZES[subStyle.size][1] + 'px';
    subs.style.color = SUB_COLOURS[subStyle.colour][1];
    const pos = SUB_POSITIONS[subStyle.position][1];
    toggleClass(subs, 'subs-top', !pos);
    subs.style.setProperty('--sub-bottom', (pos || 90) + 'px');
    subs.style.fontFamily = SUB_FONTS[subStyle.font][1];
    subs.style.fontWeight = SUB_WEIGHTS[subStyle.weight][1];
    SUB_BACK_CLASS.forEach((c, i) => { if (c) toggleClass(subs, c, i === subStyle.back); });
    // Placed lines: the same look, only their place (and maybe colour) is the file's.
    ['fontSize', 'fontFamily', 'fontWeight'].forEach(k => { subsPlaced.style[k] = subs.style[k]; });
    SUB_BACK_CLASS.forEach((c, i) => { if (c) toggleClass(subsPlaced, c, i === subStyle.back); });
    shownKey = null;
    showCues(shownCues);
  }

  // What's showing: unplaced lines in the usual block (in the file's colour
  // when it gives one), placed ones each where the file puts them. With
  // fileSubStyle off, every line uses J-FLIX's own style and position.
  function showCues(list) {
    if (subPreview && !list.length) list = [{ text: SAMPLE }];
    const useFile = pref('fileSubStyle');
    const plain = useFile ? list.filter(c => !c.place) : list;
    const placed = useFile ? list.filter(c => c.place) : [];
    const key = (useFile ? 'F:' : 'J:') + list.map(c => c.text + (useFile && c.place ? '@' + c.place.x + ',' + c.place.y : '')).join('|');
    if (key === shownKey) return;
    shownKey = key;
    shownCues = list;
    setText(subsText, plain.map(c => c.text).join('\n'));
    const colour = useFile && plain.length && plain[0].colour;
    subs.style.color = colour || SUB_COLOURS[subStyle.colour][1];
    subsPlaced.innerHTML = '';
    // Lines sharing a spot stack: each moves past the lines of the ones before
    // it, downwards from the top, upwards from the bottom.
    const used = {};
    placed.forEach(c => {
      const p = c.place;
      let lift = 0;
      if (c.stacks) {
        const spot = p.h + ',' + p.v + ',' + Math.round(p.x * 100) + ',' + Math.round(p.y * 100);
        lift = used[spot] || 0;
        used[spot] = lift + c.text.split('\n').length;
      }
      // The outer box sits on the point; the inner one shifts by its own size to the anchor.
      const box = h('div', 'subs-cue' + (p.v === 1 && p.y > 0.7 ? ' low' : ''), subsPlaced);
      box.style.left = (p.x * 100).toFixed(2) + '%';
      box.style.top = (p.y * 100).toFixed(2) + '%';
      if (lift) box.style.marginTop = (lift * 1.25 * (p.v === 1 ? -1 : 1)) + 'em';
      const t = h('span', 'subs-text', box);
      t.textContent = c.text;
      t.style.color = c.colour || SUB_COLOURS[subStyle.colour][1];
      t.style.textAlign = p.h === -1 ? 'left' : p.h === 1 ? 'right' : 'center';
      setTransform(t, 'translate(' + [-0, -50, -100][p.h + 1] + '%,' + [-0, -50, -100][p.v + 1] + '%)');
    });
  }

  function clearSubs() { showCues([]); }
  applySubStyle();

  function applySync() {
    player.setSubtitleDelay(subDelay);
  }

  function syncLabel() {
    return (subDelay > 0 ? '+' : subDelay < 0 ? '−' : '') + (Math.abs(subDelay) / 1000).toFixed(2) + ' s';
  }

  function setDelay(ms) {
    subDelay = ms;
    if (part) store.set('subDelay:' + part.id, subDelay || undefined);
    applySync();
  }

  let cast = [];
  let castIndex = -1;
  function renderCast() {
    cast = pref('castOnPause') ? (item.Role || []).slice(0, 10) : [];
    osdCast.innerHTML = '';
    if (!cast.length) return;
    const list = h('div', 'osd-cast-list', osdCast);
    cast.forEach((r, i) => {
      const p = h('div', 'osd-person', list);
      const face = h('div', 'osd-face', p);
      if (r.thumb) h('img', '', face).src = srv().image(r.thumb, 220, 220);
      else face.textContent = (r.tag || '?').charAt(0);
      h('div', 'osd-person-name', p).textContent = r.tag || '';
      h('div', 'osd-person-role', p).textContent = r.role || '';
      r._el = p;
      r._i = i;
    });
    focusCast(castIndex);
  }
  function focusCast(i) {
    castIndex = cast.length ? Math.max(-1, Math.min(cast.length - 1, i)) : -1;
    cast.forEach((r, j) => toggleClass(r._el, 'focus', j === castIndex));
    toggleClass(osdCast, 'picking', castIndex >= 0);
    toggleClass(bar, 'focus', ctlIndex < 0 && castIndex < 0);
  }
  function pickCast() {
    const r = cast[castIndex];
    if (!r) return;
    const person = { type: 'person', title: r.tag, sub: r.role || '', thumb: r.thumb, tagKey: r.tagKey, filter: r.filter, ratingKey: 'person:' + r.id + ':actor' };
    exit();
    setTimeout(() => router.push(PersonScreen(person)), 0);
  }

  function runtimeText(ms) {
    if (!ms) return '';
    const min = Math.round(ms / 60000);
    if (min < 60) return min + ' min';
    const hrs = Math.floor(min / 60), rem = min % 60;
    return hrs + ' hr' + (rem ? ' ' + rem + ' min' : '');
  }

  function renderTitles() {
    renderCast();
    const art = pref('osdArt');
    const name = item.type === 'episode' ? item.grandparentTitle : item.title;
    const logoPath = art === 'logo' ? clearLogo(item) : '';
    showLogo(osdLogo, osdTitle, logoPath ? srv().image(logoPath, 640, 200, { format: 'png' }) : '', name, () => fitText(osdTitle, 50, 32));
    const baseSub = item.type === 'episode' ? episodeLabel(item) + '   ' + episodeTitle(item) : String(item.year || '');
    const rt = runtimeText(duration || item.duration);
    setText(osdSub, [baseSub.trim(), rt].filter(Boolean).join('   ·   '));
    const summaryWhen = pref('osdSummary');
    // Settings → Hide spoilers (ui/tile.js spoiler): an episode on its
    // first watch keeps its summary to itself, even partway in.
    const hideIt = spoiler(item);
    setText(osdSummary, summaryWhen !== 'off' && !hideIt ? item.summary || '' : '');
    toggleClass(el, 'osd-sum-paused', summaryWhen === 'paused');
    const poster = art === 'poster' ? (item.type === 'episode' ? item.grandparentThumb || item.parentThumb || item.thumb : item.thumb) : '';
    toggleClass(osdTop, 'with-poster', !!poster);
    if (poster) osdPoster.src = srv().image(poster, 150, 225); else osdPoster.removeAttribute('src');
  }

  // --- Timeline ---------------------------------------------------------

  let markedFor = null;
  function report(state) {
    if (!item.ratingKey || preroll) return; // trailers before a movie aren't reported
    if (window.__ss && window.__ss.muteTimeline) return; // dev builds and desktop browsers only
    // Watched to the end here: its copies on your other servers are watched too.
    if (state === 'stopped' && duration && position >= duration * 0.9 && markedFor !== item.ratingKey) {
      markedFor = item.ratingKey;
      const done = item;
      copiesOf(done).then(list => list.forEach(c => c.server.scrobble(c.ratingKey).then(() => c.server.invalidate(),
        e => warn('copy not marked watched', c.server.name, e.message))), () => {});
      recordWatch();
    }
    srv().timeline({
      ratingKey: item.ratingKey,
      key: '/library/metadata/' + item.ratingKey,
      state,
      time: Math.floor(position),
      duration: Math.floor(duration),
      'X-Plex-Session-Identifier': playSession,
    }).then(res => {
      // The server owner stopped this stream (Plex dashboard → Stop): the
      // reply says so, with the message they typed.
      const mc = res && res.MediaContainer;
      if (mc && mc.terminationCode != null && state !== 'stopped') terminated(mc.terminationText);
    });
  }

  function terminated(text) {
    if (!alive) return;
    warn('stream stopped by the server', text);
    clearInterval(timelineTimer);
    clearInterval(cueTimer);
    clearInterval(pictureTimer);
    pictureSubs.stop();
    clearInterval(textTimer);
    textSubs.stop();
    stopSubStream();
    clearInterval(upnextTimer);
    started = false;
    player.close();
    hideOsd();
    clearSubs();
    toggleClass(spinner, 'on', false);
    errorEl.classList.add('hidden');
    closePanel();
    closeChapters();
    closeQueue();
    hideUpnext();
    toggleClass(skipBtn, 'hidden', true);
    stoppedByServer = true;
    stoppedEl.innerHTML = '';
    h('div', 'ps-title', stoppedEl).textContent = 'Playback stopped';
    // Plex wraps the message: '"Name" asked to stop your playback from this server: …'.
    let msg = String(text || '').trim();
    let who = '';
    const m = /^"?([^"]+?)"? asked to stop your playback from this server[:.]?\s*([\s\S]*)$/.exec(msg);
    if (m) { who = m[1]; msg = m[2].trim(); }
    h('div', 'ps-text', stoppedEl).textContent = (who || 'The server\'s owner') + ' stopped this video.';
    if (msg) h('div', 'ps-msg', stoppedEl).textContent = '\u201c' + msg + '\u201d';
    h('div', 'ps-hint', stoppedEl).textContent = 'OK or Back to go back';
    stoppedEl.classList.remove('hidden');
  }

  function startTimeline() {
    clearInterval(timelineTimer);
    timelineTimer = setInterval(() => report(paused ? 'paused' : 'playing'), TIMELINE_MS);
  }

  // --- Opening ----------------------------------------------------------

  const limitNow = () => streamLimit(quality, srv().uri, convertKbps);

  // Stacked movies: one title over several files (Part), played in turn.
  // Times run over the whole title; each part starts where the last ended.
  function partStartOf(p) {
    let t = 0;
    for (const q of (media && media.Part) || []) {
      if (q === p) return t;
      t += q.duration || 0;
    }
    return 0;
  }

  function partAt(ms) {
    const parts = (media && media.Part) || [];
    let t = 0;
    for (let i = 0; i < parts.length; i++) {
      t += parts[i].duration || 0;
      if (ms < t || i === parts.length - 1) return parts[i];
    }
    return part;
  }

  // The next part has its own streams: keep the same language (and codec when it can).
  function switchPart(p) {
    const match = (list, s) => (s && (list.find(x => x.languageCode === s.languageCode && x.codec === s.codec) ||
      list.find(x => x.languageCode === s.languageCode))) || null;
    const audios = streamsOf(p, 2);
    audioStream = match(audios, audioStream) || audios.find(s => s.selected) || audios[0] || null;
    subStream = match(streamsOf(p, 3), subStream);
    part = p;
    partStart = partStartOf(p);
    log('part', (media.Part || []).indexOf(p) + 1, 'of', (media.Part || []).length, 'from', clock(partStart));
  }

  function partEnded() {
    const parts = (media && media.Part) || [];
    const i = parts.indexOf(part);
    if (i >= 0 && i < parts.length - 1) {
      position = partStartOf(parts[i + 1]);
      open(position).catch(e => failed(e.message));
      return;
    }
    finished();
  }

  function decideMode() {
    // Trailers and other extras live on Plex's CDN behind a redirect AVPlay
    // can't play; let the server stream them.
    if (part.key.indexOf('/services/') === 0) return 'hls';
    const directOk = DIRECT.container[media.container] && DIRECT.video[media.videoCodec] &&
      (!audioStream || (!!playedAudio() && !overChannelLimit(playedAudio().channels, pref('audioChannels'))));
    const subsOk = !subStream || isEmbeddedText(subStream) || isSidecarText(subStream) || isPicture(subStream, media);
    // Over the quality cap: Plex converts it down.
    const limit = limitNow();
    const fits = !limit.kbps || !media.bitrate || media.bitrate <= limit.kbps;
    return directOk && subsOk && fits ? 'direct' : 'hls';
  }

  // The audio track direct play uses: the chosen one, or when the TV can't
  // decode that (TrueHD, DTS) another track of the same language it can, as
  // remuxes usually carry an AC3/EAC3 one. Converting the file instead means
  // Plex remuxing the whole video, which a 4K file at 30+ Mbps can't keep up with.
  function playedAudio() {
    if (!audioStream || DIRECT.audio[audioStream.codec]) return audioStream;
    return streamsOf(part, 2).find(s => DIRECT.audio[s.codec] && s.languageCode === audioStream.languageCode &&
      !/commentary/i.test((s.title || '') + ' ' + (s.displayTitle || ''))) || null;
  }

  // A seek, track or quality change can start a new open while one is still
  // waiting on the server or AVPlay; only the latest may touch the player.
  async function open(atMs) {
    tagAt = 0; // stream tags: ask the server again
    const gen = ++openGen;
    try {
      await openStream(atMs, gen);
    } catch (e) {
      if (gen === openGen) throw e;
    }
  }

  async function openStream(atMs, gen) {
    const server = srv();
    const t0 = Date.now();
    started = false;
    toggleClass(spinner, 'on', true);
    const p = partAt(atMs);
    if (p !== part) switchPart(p);
    const local = atMs - partStart; // within this part's file
    let url;
    let textSub = false;    // the transcode sends the subtitle as text beside the video (streamSubs)
    let seekTo = local;     // where AVPlay seeks once prepared (0: already there)
    let uhd = media.videoResolution === '4k' && supports4K();
    if (mode === 'link') {
      base = 0;
      url = part.key;
    } else if (mode === 'direct') {
      base = partStart;
      url = server.url(part.key);
      if (burned !== undefined) server.stopTranscode(playSession);
      burned = undefined;
    } else {
      // The old subtitle response belongs to the transcode we're replacing:
      // close it first, so it can't hold on to (or restart) the session.
      stopSubStream();
      // Burn in only what we can't draw ourselves (image subs). Embedded text
      // we read from the file (syncText); other embedded text comes from the
      // server as text (streamSubs). Burning re-encodes the picture, which the
      // server can't do for 4K in real time (the stream never starts), so 4K
      // comes down to 1080p for it.
      let limit = limitNow();
      textSub = isEmbeddedText(subStream) && !isFileText(subStream, media);
      const burn = subStream && !isSidecarText(subStream) && !textSub && !isPicture(subStream, media) && !isFileText(subStream, media);
      if (burn && !limit.kbps && media.videoResolution === '4k') limit = Object.assign({}, limit, BURN_4K);
      const hlsUrl = offsetMs => server.transcodeUrl(item, {
        session: playSession, offsetMs,
        mediaIndex: mediaIdx, // the version being played
        partIndex: Math.max(0, (media.Part || []).indexOf(part)),
        audioChannels: pref('audioChannels') === 'original' ? 0 : Number(pref('audioChannels')),
        maxBitrate: limit.kbps || undefined, resolution: limit.kbps ? limit.resolution : undefined, remote: limit.remote,
        audioStreamID: audioStream && audioStream.id,
        subtitleStreamID: burn ? subStream.id : undefined,
        textSubtitles: textSub,
      });
      // A new start under the same session replaces the running transcode.
      burned = burn ? subStream : null;
      url = hlsUrl(local);
      // Video the TV can't decode, or burned-in subtitles, is converted for
      // sure: no need to ask Plex about the offset first.
      const converts = !!burn || !DIRECT.video[media.videoCodec];
      let decision = null;
      if (!converts) {
        decision = await server.transcodeDecision(url);
        if (!alive || gen !== openGen) return;
      }
      // Plex's playlist always spans the whole file, the part before the
      // offset as empty segments, and AVPlay fetches those one by one before
      // it plays (blocking the page meanwhile). Copied video comes in 10 s
      // segments, few enough; converted video in 1 s ones, thousands deep into
      // a film, so that starts from 0 and seeks, which Plex follows.
      if (converts || videoDecision(decision) !== 'copy') {
        base = partStart;
        uhd = false;
        if (local > 0) url = hlsUrl(0);
        if (converts || local > 0) {
          decision = await server.transcodeDecision(url);
          if (!alive || gen !== openGen) return;
        }
      } else {
        base = atMs;
        seekTo = 0;
      }
      const mc = decision.MediaContainer || {};
      if (mc.generalDecisionCode && mc.generalDecisionCode >= 2000) throw new Error(mc.generalDecisionText || 'Server refused to convert this file');
    }
    const audioCodec = mode === 'direct' && playedAudio() !== audioStream ? audioStream.codec + '→' + playedAudio().codec : audioStream && audioStream.codec;
    log('play', mode, item.title, media.container + '/' + media.videoCodec + '/' + audioCodec, (media.bitrate || '?') + 'kbps',
      'quality', limitNow().label, 'at', clock(atMs));
    player.open(url, { uhd, aspect: mode === 'direct' ? displayAspect() : 0, display: pref('displayMode') });
    await player.prepare();
    if (!alive || gen !== openGen) return;
    if (mode === 'direct' && !applyTracks()) throw new Error('subtitle is past the TV\'s track limit');
    if (seekTo > 0) {
      await player.seek(seekTo);
      if (!alive || gen !== openGen) return;
    }
    applySync();
    if (textSub) streamSubs(url); else syncSidecar();
    syncPicture();
    syncText();
    player.play();
    paused = false;
    started = true;
    position = atMs;
    if (mode === 'direct') applyTracks();
    toggleClass(el, 'paused', false);
    toggleClass(spinner, 'on', false);
    errorEl.classList.add('hidden');
    log('playing after ' + (Date.now() - t0) + 'ms (' + mode + ')');
    retriedHls = false; // playing again: a later failure gets its own retry
    report('playing');
    startTimeline();
  }

  // Anamorphic video (non-square pixels, e.g. 1280x720 at 9:8) shown at its
  // real shape. Plex's HLS output already has square pixels.
  function displayAspect() {
    const v = streamsOf(part, 1)[0];
    const par = v && v.pixelAspectRatio && String(v.pixelAspectRatio).split(':').map(Number);
    if (!v || !v.width || !v.height || !par || !par[0] || !par[1] || par[0] === par[1]) return 0;
    return v.width * par[0] / par[1] / v.height;
  }

  // Map Plex's chosen streams onto AVPlay's track list (same file order;
  // AVPlay leaves out audio it can't decode, like TrueHD). False when the
  // chosen subtitle isn't there: AVPlay lists at most 32 tracks, so files
  // with dozens of subtitles lose the later ones.
  // A track asked for before play() is ignored (seen on Tizen 10: the file's
  // default audio and first subtitle play) though AVPlay keeps it, so asking
  // again for the same one later did nothing. So tracks are picked only while
  // playing (openStream calls this again after play()), and only when AVPlay
  // is on another one.
  function applyTracks() {
    const t = player.tracks();
    const audio = playedAudio();
    if (started && audio && t.audio.length > 1) {
      const pos = streamsOf(part, 2).filter(s => DIRECT.audio[s.codec]).indexOf(audio);
      const idx = t.audio[pos];
      if (pos >= 0 && idx != null && player.current('AUDIO') !== idx) {
        player.selectAudio(idx);
        log('audio track', idx, audio.displayTitle);
      }
    }
    if (isEmbeddedText(subStream) && !isFileText(subStream, media)) {
      const pos = streamsOf(part, 3).filter(isEmbeddedText).indexOf(subStream);
      const idx = t.text[pos];
      if (pos < 0 || idx == null) return false;
      if (started && player.current('TEXT') !== idx) {
        player.selectText(idx);
        log('subtitle track', idx, subStream.displayTitle);
      }
    } else {
      player.selectText(null); // the TV's text layer stays off; J-FLIX draws the cues
      if (!isFileText(subStream, media)) clearSubs();
    }
    return true;
  }

  // An embedded text subtitle while Plex transcodes: the server sends it as
  // ASS Dialogue lines over one long response, a little ahead of the video.
  // Times are the file's own, like a sidecar's.
  let subsCtrl = null;
  function stopSubStream() {
    if (subsCtrl) subsCtrl.abort();
    subsCtrl = null;
  }

  function streamSubs(startUrl) {
    stopSubStream();
    clearInterval(cueTimer);
    clearSubs();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    subsCtrl = ctrl;
    const track = new CueTrack([]);
    // Plex sends the track's [Script Info] and styles first, then its Dialogue lines.
    const reader = new AssReader();
    cueTrack = track;
    cueFor = subStream;
    fetch(srv().subtitlesUrl(startUrl), { signal: ctrl ? ctrl.signal : undefined })
      .then(async res => {
        if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
        log('subtitles streaming as text', subStream && subStream.displayTitle);
        const body = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let rest = '';
        for (;;) {
          const chunk = await body.read();
          if (chunk.done || cueTrack !== track) break;
          rest += decoder.decode(chunk.value, { stream: true });
          const lines = rest.split(/\r?\n/);
          rest = lines.pop();
          lines.forEach(line => {
            const cue = reader.line(line);
            if (cue) track.add(cue);
          });
        }
      })
      .catch(e => { if (cueTrack === track && alive && e.name !== 'AbortError') warn('subtitle stream failed', e.message); });
    cueTimer = setInterval(() => {
      if (cueTrack && started) showCues(cueTrack.showing(base + player.time() - partStart - subDelay));
    }, 120);
  }

  // Start/stop drawing an external subtitle file for the current selection.
  function syncSidecar() {
    stopSubStream();
    if (!isSidecarText(subStream)) {
      cueTrack = null;
      cueFor = null;
      clearInterval(cueTimer);
      if (!isEmbeddedText(subStream)) clearSubs();
      return;
    }
    if (cueFor === subStream) return;
    cueFor = subStream;
    const stream = subStream;
    cueTrack = null;
    fetch(srv().url(stream.key, { encoding: 'utf-8' }))
      .then(r => r.text())
      .then(text => {
        if (cueFor !== stream || !alive) return;
        cueTrack = new CueTrack(parseSubtitles(text, stream.codec));
        log('subtitles loaded', stream.displayTitle, cueTrack.cues.length + ' cues');
      })
      .catch(e => warn('subtitle fetch failed', e.message));
    clearInterval(cueTimer);
    cueTimer = setInterval(() => {
      if (cueTrack && started) showCues(cueTrack.showing(base + player.time() - partStart - subDelay));
    }, 120);
  }

  // Start/stop drawing a picture subtitle (PGS). Read from the file either
  // way: playing directly, or while Plex converts the sound (DTS, TrueHD),
  // where the times are the file's own as for a sidecar.
  function syncPicture() {
    if (!isPicture(subStream, media) || burned) {
      clearInterval(pictureTimer);
      pictureTimer = 0;
      pictureSubs.stop();
      return;
    }
    const server = srv();
    const sub = subStream;
    const open = sub.key
      ? () => fetch(server.url(sub.key)).then(r => {
        if (!r.ok) throw new Error('idx HTTP ' + r.status);
        return r.text();
      }).then(text => sidecarSource(text, wholeFileReader(server, sub.key + '.sub'), sub.languageTag || (sub.languageCode || '').slice(0, 2)))
      : () => embeddedSource(rangeReader(server, part.key), sub.index);
    const v = streamsOf(part, 1)[0];
    pictureSubs.load(sub, open, displayAspect() || (v && v.width && v.height ? v.width / v.height : 0));
    if (!pictureTimer) {
      pictureTimer = setInterval(() => {
        if (started) pictureSubs.show(base + player.time() - partStart - subDelay);
      }, 120);
    }
  }

  // Text inside the MKV, read from the file as picture subtitles are (mkvtext.js):
  // its cues are drawn here on the same clock as the rest.
  function syncText() {
    if (!isFileText(subStream, media)) {
      clearInterval(textTimer);
      textTimer = 0;
      textSubs.stop();
      return;
    }
    const server = srv();
    const sub = subStream;
    const key = part.key;
    textSubs.load(sub, () => openTextTrack(rangeReader(server, key), sub.index));
    if (!textTimer) {
      textTimer = setInterval(() => {
        if (started) textSubs.show(base + player.time() - partStart - subDelay);
      }, 120);
    }
  }

  // The file has no index for the text track: the TV's text (or Plex's) takes over.
  function textFailed(reason) {
    const stream = subStream;
    if (!alive || !stream || !isFileText(stream, media)) return;
    unreadable.add(stream.id);
    warn('text subtitle needs the TV or Plex (' + reason + ')');
    clearInterval(textTimer);
    textTimer = 0;
    mode = decideMode();
    triedFallback = false;
    open(position).catch(e => failed(e.message));
  }

  // The file has no index of the subtitle's packets: Plex burns it in.
  function pictureFailed(reason) {
    const stream = pictureSubs.stream || subStream;
    if (!alive || !stream) return;
    unreadable.add(stream.id);
    if (subStream !== stream) return;
    warn('picture subtitle needs burning in (' + reason + ')');
    clearInterval(pictureTimer);
    pictureTimer = 0;
    mode = decideMode();
    triedFallback = false;
    open(position).catch(e => failed(e.message));
  }

  // The next trailer, or the movie after the last (or now: all).
  function nextPreroll(all) {
    const i = all ? preroll.list.length : preroll.index + 1;
    const next = preroll.list[i];
    router.replace(next ? PlayerScreen(next, { offset: 0, preroll: Object.assign({}, preroll, { index: i }) })
      : PlayerScreen(preroll.feature, { offset: 0, mediaIndex: preroll.mediaIndex, afterTrailers: true }));
  }

  async function start() {
    try {
      // A trailer from Plex's catalogue (a title not in the library): its
      // link as is, nothing asked of or reported to the server.
      if (initial.streamUrl) {
        media = { container: 'hls', videoCodec: 'h264', Part: [{ id: 'link', key: initial.streamUrl }] };
        part = media.Part[0];
        partStart = 0;
        mode = 'link';
        renderTitles();
        position = offset || 0;
        renderProgress(position);
        showOsd();
        await open(position);
        return;
      }
      // The full record goes out now, beside the trailers' lookup (checking
      // every file takes a while on a NAS), and is applied as it lands.
      fullDone = false;
      const fullReq = srv().metadata(item.ratingKey, { markers: true, chapters: true, checkFiles: true });
      fullSettled = fullReq.then(rec => {
        fullDone = true;
        fullRec = rec || null;
        if (alive && rec) applyFull(rec);
        return rec;
      }, e => { fullDone = true; throw e; });
      fullSettled.catch(() => {}); // a title with its streams doesn't wait on it; failures are reported where they're needed

      // A movie from the start: Plex's Cinema Trailers and/or the server's
      // pre-roll video first.
      const count = pref('cinemaTrailers');
      const wantPreroll = pref('cinemaPreroll');
      if (!preroll && !afterTrailers && (count > 0 || wantPreroll) && initial.type === 'movie' && offset === 0 && !queue.length) {
        const raw = await srv().prerolls(initial.ratingKey, count || 1).catch(e => { warn('prerolls failed', e); return []; });
        if (!alive) return;
        const isTrailer = m => m.subtype === 'trailer' || m.extraType === 1;
        const before = raw.filter(m => (isTrailer(m) ? count > 0 : wantPreroll));
        if (before.length) {
          log('player: ' + before.length + ' before the movie');
          router.replace(PlayerScreen(before[0], { offset: 0, preroll: { list: before, index: 0, feature: initial, mediaIndex } }));
          return;
        }
      }
      // A title that came with its streams (a Title page's) plays from them;
      // one from a list without them waits for its full record first.
      if (!hasStreams(item)) {
        const rec = await fullSettled;
        if (!alive) return;
        item = rec;
      }
      if (!(await prepareFile())) return;
      if (offset == null) offset = item.viewOffset || 0;
      position = offset;
      renderProgress(position);
      showOsd();
      await open(offset);
      if (store.get('playbackInfo', false)) setInfo(true);
    } catch (e) {
      failed(e.message || String(e));
    }
  }

  // Whether an item already has its Media, Part and Stream lists.
  function hasStreams(it) {
    return (it.Media || []).some(m => (m.Part || []).some(p => (p.Stream || []).length));
  }

  // Markers, chapters and the queue, from the full record.
  function applyFull(rec) {
    duration = rec.duration || duration;
    markers = markersFor(rec);
    renderMarks();
    fillFromIntroDb(rec);
    setChapters(rec.Chapter || []);
    loadQueue();
  }

  // A file Plex still lists but that's gone (an old copy after Sonarr or
  // Radarr upgraded it, before Plex empties its trash) is not played.
  function isGoneMedia(m) {
    return !!m && (m.Part || []).some(p => p.exists === false || p.accessible === false);
  }

  // The version to play, from the item (`src`): the one asked for on the
  // first item, else the first; another version that's there when that one's gone.
  function chooseVersion(src) {
    const versions = src.Media || [];
    let idx = src.ratingKey === initial.ratingKey ? Math.min(mediaIndex, versions.length - 1) : 0;
    if (!versions[idx]) idx = 0;
    let m = versions[idx];
    if (isGoneMedia(m)) {
      const other = versions.findIndex(x => x !== m && !isGoneMedia(x));
      if (other < 0) throw new Error(MISSING_FILE);
      warn('player: version missing on the server, playing another', ((m.Part || [])[0] || {}).file);
      idx = other;
      m = versions[other];
    }
    mediaIdx = idx;
    return m;
  }

  // The file to play (its version, part, tracks and mode), from `src` (the
  // item, or its full record). Track choices are saved to the server in the background.
  async function prepareFile(src = item) {
    media = chooseVersion(src);
    part = media && media.Part && media.Part[0];
    if (!part) throw new Error('No playable media');
    partStart = 0;
    rewind = null;
    // Your audio and subtitles for the show or movie, else its library's rule.
    await applyTrackChoice(src, part, cachedTrackSettings()).catch(e => warn('track choice failed', e));
    if (!alive) return false;
    const audios = streamsOf(part, 2);
    audioStream = audios.find(s => s.selected) || audios[0] || null;
    subStream = streamsOf(part, 3).find(s => s.selected) || null;
    subDelay = store.get('subDelay:' + part.id, 0);
    renderTitles();
    mode = decideMode();
    return true;
  }

  function failed(msg) {
    if (!alive) return;
    // Before blaming the stream: the full record says whether this file is
    // still there (it was only asked for beside playback, not before it).
    if (!fullDone && fullSettled) {
      const again = () => { if (alive) failed(msg); };
      fullSettled.then(again, again);
      return;
    }
    if (fullRec && media && isGoneMedia((fullRec.Media || [])[mediaIdx])) {
      // Plex lists the file but it's gone: another version that's there, else say so.
      warn('player: file missing on the server (' + msg + ')');
      prepareFile(fullRec).then(ok => {
        if (ok && alive) open(position).catch(e => failed(e.message));
      }, e => { if (alive) showError(e.message); });
      return;
    }
    // A converted stream that didn't load (it can trip over its own restart
    // after a seek): stop that conversion and try once more, same spot.
    if (mode === 'hls' && !retriedHls && media) {
      warn('converted stream failed (' + msg + '), retrying once');
      retriedHls = true;
      stopSubStream();
      srv().stopTranscode(playSession).then(() => {
        if (alive) open(position).catch(e => failed(e.message));
      });
      return;
    }
    if (mode === 'direct' && !triedFallback && media) {
      // The file looked direct-playable but the TV choked: let Plex convert it.
      warn('direct play failed (' + msg + '), falling back to HLS');
      triedFallback = true;
      mode = 'hls';
      open(position).catch(e => failed(e.message));
      return;
    }
    showError(msg);
  }

  function showError(msg) {
    error('playback failed', msg);
    toggleClass(spinner, 'on', false);
    errorEl.classList.remove('hidden');
    setText(errorEl, msg === MISSING_FILE ? msg : 'Playback failed: ' + msg);
  }

  // --- Controls ---------------------------------------------------------

  function togglePause() {
    if (!started) return;
    clearTimeout(pauseBadgeTimer);
    if (paused) {
      player.play();
      paused = false;
      focusCast(-1);
      toggleClass(pauseBig, 'on', false);
      showOsd();
    } else {
      player.pause();
      paused = true;
      toggleClass(pauseBig, 'on', true);
      pauseBadgeTimer = setTimeout(() => toggleClass(pauseBig, 'on', false), 3000);
      showOsd(true);
    }
    toggleClass(el, 'paused', paused);
    report(paused ? 'paused' : 'playing');
  }

  function seekBy(dir) {
    if (!started) return;
    const now = Date.now();
    seekCount = now - lastSeekAt < 700 ? seekCount + 1 : 0;
    lastSeekAt = now;
    // Held, the remote repeats about ten times a second: the steps grow slowly.
    const step = seekCount < 12 ? 10000 : seekCount < 28 ? 20000 : seekCount < 50 ? 30000 : 60000;
    const from = seekTarget == null ? position : seekTarget;
    seekTarget = Math.max(0, Math.min(duration - 3000, from + dir * step));
    previewAt(seekTarget);
    toggleClass(el, 'seeking', true);
    setText(seekLabel, seekText(seekTarget));
    renderProgress(seekTarget);
    showOsd(true);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(commitSeek, SEEK_COMMIT_MS);
  }

  // Preview frame over the knob while scrubbing, from the server's preview
  // thumbnails (Plex: "Generate video preview thumbnails"); one still per
  // request, fetched once the scrubbing pauses briefly.
  let thumbTimer = 0;
  function previewAt(ms) {
    const p = part && partAt(ms);
    if (!p || p.indexes !== 'sd' || mode === 'link') return;
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => {
      toggleClass(seekThumb, 'on', false);
      seekThumb.src = srv().url('/library/parts/' + p.id + '/indexes/sd/' + Math.floor(ms - partStartOf(p)));
    }, 120);
  }

  // The skip controls: same deferred commit as arrow seeking, so
  // repeated presses add up before the (slow) seek happens.
  function jumpBy(ms) {
    if (!started) return;
    const from = seekTarget == null ? position : seekTarget;
    seekTarget = Math.max(0, Math.min(duration - 3000, from + ms));
    previewAt(seekTarget);
    toggleClass(el, 'seeking', true);
    setText(seekLabel, seekText(seekTarget));
    renderProgress(seekTarget);
    showOsd(true);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(commitSeek, SEEK_COMMIT_MS);
  }

  // --- Subtitles after rewinding (Settings → Playback → Subtitles) --------
  // With subtitles off, a rewind shows them in the language being heard (else
  // the preferred one) until the video is back where it was, as in Apple's
  // player: a text file beside the video, or a text track inside a file
  // playing directly (a converted stream would have to restart for it).
  // Not when they're off by a choice: turned off for this title, or wanted
  // only when the audio is in another language, which this isn't.
  let rewind = null; // { until }
  let userDisabledSubs = false;
  function rewindSubs(until) {
    if (rewind) { rewind.until = Math.max(rewind.until, until); return; }
    if (!pref('rewindSubs') || subStream || userDisabledSubs || !part) return;
    const acct = cachedTrackSettings();
    if (!acct || acct.autoSelectSubtitle === 1 || showTracks(item).subtitle === 'off' || resolveTracks(item, part, acct).picked) return;
    const audio = playedAudio() || audioStream;
    const lang = (audio && audio.languageCode) || pref('preferredLanguage');
    const subs = streamsOf(part, 3).filter(s => sameLang(s.languageCode, lang) && !isForced(s));
    const pick = subs.find(isSidecarText) || subs.find(s => isFileText(s, media)) || (mode === 'direct' ? subs.find(isEmbeddedText) : null);
    if (!pick) return;
    rewind = { until };
    subStream = pick;
    if (isSidecarText(pick)) syncSidecar(); else if (isFileText(pick, media)) syncText(); else applyTracks();
    log('subtitles after rewinding', pick.displayTitle, 'until', until);
  }
  // Back where the rewind started (or a track picked meanwhile): off again.
  function endRewindSubs(keep) {
    if (!rewind) return;
    rewind = null;
    if (keep) return;
    subStream = null;
    syncSidecar();
    syncText();
    if (mode === 'direct') applyTracks();
  }

  async function commitSeek() {
    clearTimeout(seekTimer);
    if (seekTarget == null) return;
    const target = seekTarget;
    seekTarget = null;
    if (target < position - 1000) rewindSubs(position);
    toggleClass(el, 'seeking', false);
    showOsd();
    position = target;
    try {
      if ((mode === 'direct' || mode === 'link') && partAt(target) === part) {
        toggleClass(spinner, 'on', true);
        await player.seek(target - partStart);
        toggleClass(spinner, 'on', false);
        if (mode === 'direct') applyTracks(); // a seek can bring the file's own text back
        if (paused) togglePause();
      } else {
        await open(target);
      }
    } catch (e) {
      warn('seek failed, reopening', e.message);
      open(target).catch(err => failed(err.message));
    }
  }

  // --- Chapters ----------------------------------------------------------
  // From the file's chapter list (the server's chapter thumbnails, when it
  // made them). The strip opens on the current chapter; OK jumps there.

  function setChapters(list) {
    chapters = list.length > 1 ? list : [];
    toggleClass(chaptersHint, 'hidden', !chapters.length);
    ticks.innerHTML = '';
    if (!duration) return;
    chapters.slice(1).forEach(c => {
      const t = h('i', '', ticks);
      t.style.left = Math.round(c.startTimeOffset / duration * (W - 204)) + 'px';
    });
  }

  function chapterAt(ms) {
    let i = 0;
    chapters.forEach((c, k) => { if (ms >= c.startTimeOffset) i = k; });
    return i;
  }

  function chapterName(c, i) {
    return c.tag || 'Chapter ' + (i + 1);
  }

  // While seeking: the time, and the chapter it's in when the file has chapters.
  function seekText(ms) {
    if (!chapters.length) return clock(ms, long());
    const i = chapterAt(ms);
    return clock(ms, long()) + '  ·  ' + chapterName(chapters[i], i);
  }

  // The skippable parts on the seek bar, with what they are on them.
  const MARK_NAMES = { intro: 'Intro', credits: 'Credits', recap: 'Recap', commercial: 'Ad' };
  function renderMarks() {
    marks.innerHTML = '';
    if (!duration) return;
    const w = W - 204;
    // Labels over their stretch; one that would run into the label before it
    // (a recap straight before the intro) joins that one: "Recap · Intro".
    const CHAR = 10; // about one letter of the 18 px label
    let last = null;
    markers.forEach(m => {
      const from = Math.max(0, m.startTimeOffset) / duration;
      const to = Math.min(duration, m.endTimeOffset) / duration;
      if (!(to > from)) return;
      const s = h('i', 'mark-' + m.type, marks);
      const left = Math.round(from * w);
      s.style.left = left + 'px';
      s.style.width = Math.max(4, Math.round((to - from) * w)) + 'px';
      const name = MARK_NAMES[m.type] || '';
      if (!name || (to - from) * w <= 36) return;
      if (last && left < last.end + 12) {
        if (last.el.textContent.indexOf(name) === -1) last.el.textContent += ' \u00b7 ' + name;
        last.end = last.left + last.el.textContent.length * CHAR;
        return;
      }
      const label = h('span', '', s);
      label.textContent = name;
      last = { el: label, left, end: left + name.length * CHAR };
    });
  }

  function openChapters() {
    if (!chapters.length) return;
    if (!chapterTiles.length) {
      chapterTiles = chapters.map((c, i) => {
        const t = h('div', 'chapter', chapterTrack);
        const img = h('img', '', t);
        img.alt = '';
        if (c.thumb) img.src = srv().image(c.thumb, 352, 198);
        h('div', 'chapter-name', t).textContent = chapterName(c, i);
        h('div', 'chapter-time', t).textContent = clock(c.startTimeOffset, long());
        return t;
      });
    }
    chapterIndex = chapterAt(seekTarget == null ? position : seekTarget);
    renderChapters();
    chapterStrip.classList.remove('hidden');
    toggleClass(el, 'strip-on', true);
    hideOsd();
  }

  const CHAPTER_STEP = 376; // tile width + gap
  function renderChapters() {
    chapterTiles.forEach((t, i) => toggleClass(t, 'focus', i === chapterIndex));
    // Keep the focused tile in view, starting to scroll from the third.
    const shift = Math.max(0, Math.min(chapterIndex - 2, chapters.length - 5)) * CHAPTER_STEP;
    setTransform(chapterTrack, 'translateX(' + -shift + 'px)');
  }

  function closeChapters() {
    chapterStrip.classList.add('hidden');
    toggleClass(el, 'strip-on', !queueStrip.classList.contains('hidden'));
  }

  function chapterKey(action) {
    switch (action) {
      case 'left': case 'right':
        chapterIndex = Math.max(0, Math.min(chapters.length - 1, chapterIndex + (action === 'left' ? -1 : 1)));
        renderChapters();
        return true;
      case 'enter':
        closeChapters();
        goToChapter(chapterIndex);
        return true;
      case 'back': case 'up': closeChapters(); ctlIndex = PLAY_CTL; showOsd(); return true;
    }
    return true;
  }

  function goToChapter(i) {
    if (!started || !chapters[i]) return;
    seekTarget = Math.min(chapters[i].startTimeOffset, duration - 3000);
    toggleClass(el, 'seeking', true);
    setText(seekLabel, seekText(seekTarget));
    renderProgress(seekTarget);
    showOsd(true);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(commitSeek, SEEK_COMMIT_MS);
  }

  // --- Play queue --------------------------------------------------------
  // What comes after this video: the shuffle or playlist queue, or the rest
  // of the season (then the next season's first). OK plays that one, and the
  // queue goes on from there.
  let upcoming = [];
  let queueTiles = [];
  let queueIndex = 0;

  async function loadQueue() {
    try {
      if (queue.length) upcoming = queue.slice(0, 30);
      else if (item.type === 'episode') {
        const eps = await srv().children(item.parentRatingKey);
        const i = eps.findIndex(e => e.ratingKey === item.ratingKey);
        upcoming = i >= 0 ? eps.slice(i + 1, i + 31) : [];
        if (!upcoming.length) { const n = await loadNext(); upcoming = n ? [n] : []; }
      }
    } catch (e) { upcoming = []; }
    if (!alive) return;
    // Never for episodes: Up next covers those, and the row is full enough.
    CONTROLS[QUEUE_CTL].hidden = !upcoming.length || item.type === 'episode';
    toggleClass(ctlEls[QUEUE_CTL], 'hidden', CONTROLS[QUEUE_CTL].hidden);
  }

  function openQueue() {
    if (!upcoming.length) return;
    if (!queueTiles.length) {
      queueTiles = upcoming.map(it => {
        const t = h('div', 'chapter', queueTrack);
        const img = h('img', '', t);
        img.alt = '';
        const ep = it.type === 'episode';
        const art = ep ? it.thumb : it.art || it.thumb;
        if (art) img.src = srv().image(art, 352, 198, ep && spoilerPicture(it) ? spoilerBlur(352) : undefined);
        h('div', 'chapter-name', t).textContent = ep ? episodeLabel(it) + '  ' + episodeTitle(it) : it.title;
        h('div', 'chapter-time', t).textContent = ep ? it.grandparentTitle || '' : String(it.year || '');
        return t;
      });
    }
    queueIndex = 0;
    renderQueue();
    queueStrip.classList.remove('hidden');
    toggleClass(el, 'strip-on', true);
    hideOsd();
  }

  function renderQueue() {
    queueTiles.forEach((t, i) => toggleClass(t, 'focus', i === queueIndex));
    const shift = Math.max(0, Math.min(queueIndex - 2, upcoming.length - 5)) * CHAPTER_STEP;
    setTransform(queueTrack, 'translateX(' + -shift + 'px)');
  }

  function closeQueue() {
    queueStrip.classList.add('hidden');
    toggleClass(el, 'strip-on', !chapterStrip.classList.contains('hidden'));
  }

  function queueKey(action) {
    switch (action) {
      case 'left': case 'right':
        queueIndex = Math.max(0, Math.min(upcoming.length - 1, queueIndex + (action === 'left' ? -1 : 1)));
        renderQueue();
        return true;
      case 'enter': {
        closeQueue();
        const pick = upcoming[queueIndex];
        // From the queue: the rest of it after the pick. From the season:
        // the next episode is found again from wherever the pick is.
        const rest = queue.length ? queue.slice(queue.indexOf(pick) + 1) : [];
        router.replace(PlayerScreen(pick, { offset: pick.viewOffset || 0, queue: rest }));
        return true;
      }
      case 'back': case 'up': closeQueue(); showOsd(); return true;
    }
    return true;
  }

  // CH▲/CH▼: next chapter, or back to this chapter's start (the one before
  // when already within its first few seconds).
  function stepChapter(dir) {
    if (!chapters.length) return;
    const at = seekTarget == null ? position : seekTarget;
    let i = chapterAt(at);
    if (dir > 0) i++;
    else if (at - chapters[i].startTimeOffset < 5000) i--;
    goToChapter(Math.max(0, Math.min(chapters.length - 1, i)));
  }

  // --- Skip intro / credits ---------------------------------------------

  // The server's intro and credits markers, plus (Settings → Playback →
  // Chapter markers) chapters whose names match the intro / recap / credits patterns:
  // when the server has none of that kind, or always.
  function markersFor(it) {
    const want = type => markerMode(type) !== 'off';
    const list = (it.Marker || []).filter(m => MARKER_PREFS[m.type] && want(m.type));
    const mode = pref('chapterMarkers');
    const chs = it.Chapter || [];
    if (mode === 'off' || chs.length < 2) return list;
    const used = new Set(); // "Opening Credits" matches both: it counts as the intro
    ['intro', 'recap', 'credits'].forEach(type => {
      if (!want(type) || (mode === 'missing' && list.some(m => m.type === type))) return;
      let re;
      try { re = new RegExp(pref(type + 'Pattern'), 'i'); } catch (e) { return; }
      chs.forEach((c, i) => {
        if (used.has(i) || !re.test((c.tag || '').trim())) return;
        used.add(i);
        const end = c.endTimeOffset || (chs[i + 1] && chs[i + 1].startTimeOffset) || duration;
        if (end > c.startTimeOffset) list.push({ type, startTimeOffset: c.startTimeOffset, endTimeOffset: end, fromChapter: true });
      });
    });
    return list.sort((a, b) => a.startTimeOffset - b.startTimeOffset);
  }

  // Settings → Playback → Fill in from IntroDB: for the marker types Plex
  // (and the chapter names) had nothing for.
  function fillFromIntroDb(it) {
    if (!pref('introDb') || it.type !== 'episode') return;
    const want = type => markerMode(type) !== 'off';
    const missing = ['intro', 'recap', 'credits'].filter(t => want(t) && !markers.some(m => m.type === t));
    if (!missing.length) return;
    introDbPending = true;
    introDbMarkers(it).then(list => {
      introDbPending = false;
      if (!alive || item.ratingKey !== it.ratingKey) return;
      const add = list.filter(m => missing.indexOf(m.type) !== -1);
      if (!add.length) return;
      log('IntroDB markers', add.map(m => m.type + ' ' + clock(m.startTimeOffset)).join(', '));
      markers = markers.concat(add).sort((a, b) => a.startTimeOffset - b.startTimeOffset);
      renderMarks();
      skipFor = undefined; // re-evaluate the Skip button now
      updateSkip(position);
    });
  }

  function updateSkip(ms) {
    // The final credits bring up the up-next card instead of Skip Credits
    // (unless credits are auto-skipped, or there's nothing next). Without a
    // credits mark (Plex often has none), the card comes up UPNEXT_LEAD
    // before the end rather than only once the video has ended.
    const fc = markers.find(x => x.type === 'credits' && x.endTimeOffset >= duration - 60000);
    const from = fc ? (markerMode('credits') === 'auto' ? Infinity : fc.startTimeOffset)
      : duration > 2 * UPNEXT_LEAD ? duration - UPNEXT_LEAD : Infinity;
    const inFinal = ms >= from && (item.type === 'episode' || queue.length > 0) && !noNext;
    if (inFinal && upnextState === 'none' && !upnextDismissed) showUpnext(false);
    else if (!inFinal && upnextState === 'credits') hideUpnext();
    let m = markers.find(x => !x.dismissed && ms >= x.startTimeOffset && ms < x.endTimeOffset - 1000) || null;
    if (m === fc && inFinal) m = null;
    if (m === skipFor) return;
    skipFor = m;
    toggleClass(skipBtn, 'hidden', !m);
    if (m) setText(skipBtn, SKIP_LABELS[m.type]);
    if (m && markerMode(m.type) === 'auto') skip();
  }

  function skip() {
    const m = skipFor;
    m.dismissed = true;
    updateSkip(position);
    // The final credits: straight to the next episode (or its card, when
    // autoplay is off or the credits were skipped by hand).
    if (m.type === 'credits' && (item.type === 'episode' || queue.length) && m.endTimeOffset >= duration - 60000) {
      if (markerMode('credits') === 'auto' && pref('autoplay') && !isAsleep()) {
        loadNext().then(next => {
          if (!alive) return;
          nextItem = next;
          if (next) { countAutoplay(); playNext(); } else finished();
        });
      } else {
        finished();
      }
      return;
    }
    seekTarget = Math.min(m.endTimeOffset, duration - 3000);
    commitSeek();
  }

  // --- Audio / subtitle picker and options ------------------------------
  // Two columns: audio and subtitles, or in search mode language and results.
  // Options (quality, subtitle look and sync) is its own one-column overlay.

  let panelMode = 'tracks';
  let panelCol = 0;
  let panelIndex = [0, 0];
  let panelLists = [[], []];
  let panelHeads = [];
  let searchToken = 0;

  function osdResume() {
    if (!el.classList.contains('osd-on')) return;
    renderControls();
    showOsd();
  }

  function openAudio() {
    clearTimeout(osdTimer);
    const audios = streamsOf(part, 2);
    showMenu({
      title: 'Audio',
      anchor: ctlEls[AUDIO_CTL],
      above: true,
      oneLine: true,
      items: audios.map(s => ({
        label: s.displayTitle || s.language || 'Track',
        icon: '',
        on: s === audioStream,
        run: () => choose(0, { stream: s }),
      })),
      onClose: osdResume,
    });
  }

  function openSubtitles() {
    clearTimeout(osdTimer);
    const texts = streamsOf(part, 3);
    showMenu({
      title: 'Subtitles',
      anchor: ctlEls[SUB_CTL],
      above: true,
      oneLine: true,
      items: [{ label: 'Off', icon: '', on: !subStream, run: () => choose(1, { stream: null }) }]
        .concat(texts.map(s => ({
          label: subtitleLabel(s),
          icon: '',
          on: s === subStream,
          run: () => choose(1, { stream: s }),
        })))
        .concat([{ label: 'Search subtitles…', icon: '', run: () => openSearch() }]),
      onClose: osdResume,
    });
  }

  function openOptions() {
    clearTimeout(osdTimer);
    searchToken++;
    const rows = optionRows();
    const items = [];
    const mapped = [];
    const refresh = () => {
      const fresh = optionRows().filter(r => !r.heading);
      mapped.forEach((it, i) => {
        if (fresh[i]) relabel(it, it.label, fresh[i].value || '');
      });
    };
    rows.forEach(r => {
      if (r.heading) {
        if (items.length) items.push(null);
        return;
      }
      const it = r.pick
        ? { label: r.label, icon: '', end: r.value || '', run: () => r.pick() }
        : {
          label: r.label,
          icon: '',
          end: r.value || '',
          stay: true,
          adjust: dir => { r.step(dir); refresh(); },
          run: () => { if (r.reset) r.reset(); else r.step(1); refresh(); },
        };
      items.push(it);
      mapped.push(it);
    });
    showMenu({
      title: 'Options',
      anchor: ctlEls[OPT_CTL],
      above: true,
      items,
      onClose: osdResume,
    });
  }

  function showPanel() {
    renderPanel();
    panel.classList.remove('hidden');
    // Subtitles move into the space left of the panel.
    toggleClass(el, 'side-on', true);
    toggleClass(el, 'side-wide', panelMode !== 'options' && panelMode !== 'fonts');
    clearTimeout(osdTimer);
  }

  // Options: quality, subtitle look and sync. OK changes the value in place
  // (the overlay stays open so the effect is visible).
  // Label on the left, value on the right; ◀ ▶ change it either way and OK
  // steps forward (Sync: ◀ earlier, ▶ later, OK resets). Headings split
  // playback from the subtitle look.
  // A look laid over the picture (ui/sleeve.js); kept for the next video too.
  function stepSleeve(dir) {
    const keys = Object.keys(SLEEVES);
    setPref('sleeve', keys[(Math.max(0, keys.indexOf(pref('sleeve'))) + dir + keys.length) % keys.length]);
    applySleeve(sleeve, pref('sleeve'));
  }

  function optionRows() {
    const look = (key, list) => dir => {
      subStyle[key] = (subStyle[key] + dir + list.length) % list.length;
      saveSubStyle(subStyle);
      applySubStyle();
    };
    const sub = (label, value, step) => ({ label, value, step, subs: true });
    return [
      { heading: 'Playback' },
      { label: 'Quality', value: limitNow().label, pick: pickQuality },
      ...(pref('sleeves') ? [{ label: 'Sleeves', value: SLEEVES[pref('sleeve')] || SLEEVES.off, step: stepSleeve }] : []),
      { label: 'File info', value: '', pick: () => showFileInfo(item) },
      { label: 'Playback info', value: store.get('playbackInfo', false) ? 'On' : 'Off', step: () => setInfo(!store.get('playbackInfo', false)) },
      // Original / 5.1 / Stereo: reopens at the same spot (saved as the default too).
      { label: 'Audio channels', value: AUDIO_CHANNELS[pref('audioChannels')] || 'Original', step: dir => setChannels(dir) },
      { heading: 'Subtitles' },
      sub('Size', SUB_SIZES[subStyle.size][0], look('size', SUB_SIZES)),
      sub('Colour', SUB_COLOURS[subStyle.colour][0], look('colour', SUB_COLOURS)),
      Object.assign(sub('Font', SUB_FONTS[subStyle.font][0], look('font', SUB_FONTS)), { pick: openFonts }),
      sub('Weight', SUB_WEIGHTS[subStyle.weight][0], look('weight', SUB_WEIGHTS)),
      sub('Position', SUB_POSITIONS[subStyle.position][0], look('position', SUB_POSITIONS)),
      sub('Style', SUB_BACKS[subStyle.back], look('back', SUB_BACKS)),
      sub('Subtitle styling', pref('fileSubStyle') ? 'File\u2019s own' : 'J-FLIX', () => { setPref('fileSubStyle', !pref('fileSubStyle')); applySubStyle(); }),
      Object.assign(sub('Sync', syncLabel(), dir => setDelay(subDelay + dir * SYNC_STEP)), { reset: () => setDelay(0) }),
    ];
  }

  // Options → Font → OK: every font as a list, each name in its own face; the
  // sample line follows the focus. OK keeps it, Back puts the old one back.
  let fontWas = 0;
  function openFonts() {
    fontWas = subStyle.font;
    panelMode = 'fonts';
    panelHeads = [{ name: 'Font', icon: icons.gear }];
    panelLists = [SUB_FONTS.map((f, i) => ({ label: f[0], font: f[1], on: i === fontWas }))];
    panelIndex = [fontWas];
    panelCol = 0;
    showPanel();
  }

  function fontsKey(action) {
    if (action === 'up' || action === 'down') {
      panelIndex[0] = Math.max(0, Math.min(SUB_FONTS.length - 1, panelIndex[0] + (action === 'up' ? -1 : 1)));
      subStyle.font = panelIndex[0];
      applySubStyle();
      renderPanel();
      return true;
    }
    if (action === 'enter' || action === 'back') {
      if (action === 'back') subStyle.font = fontWas;
      saveSubStyle(subStyle);
      applySubStyle();
      openOptions();
      // Back on the Font row.
      panelIndex[0] = Math.max(1, panelLists[0].findIndex(r => r.label === 'Font'));
      renderPanel();
    }
    return true;
  }

  // A sample line while a subtitle-look row is focused and nothing's showing,
  // so changes can be seen.
  const SAMPLE = 'Subtitles will look like this';
  function previewSubs(on) {
    subPreview = !!on;
    if (on && !shownCues.length) showCues([{ text: SAMPLE }]);
    else if (!on && shownCues.length === 1 && shownCues[0].text === SAMPLE) clearSubs();
  }

  // --- Stream tags (Settings → Stream tags): what plays, under the title.
  // Converting, the server's session says what each stream became; asked at
  // most every 5 s while the controls show.
  const VCODECS = { hevc: 'HEVC', h264: 'H.264', av1: 'AV1', vp9: 'VP9', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1' };
  const ACODECS = { eac3: 'Dolby Digital+', ac3: 'Dolby Digital', truehd: 'TrueHD', dca: 'DTS', dts: 'DTS', aac: 'AAC', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', pcm: 'PCM', vorbis: 'Vorbis' };
  // By width too: a widescreen film's black bars are cut off (1920×800 is 1080p).
  const resName = (h, w = 0) => (!h && !w ? '' : h >= 1600 || w >= 3000 ? '4K' : h >= 900 || w >= 1800 ? '1080p' : h >= 650 || w >= 1200 ? '720p' : 'SD');
  const chName = n => ({ 1: 'Mono', 2: 'Stereo', 6: '5.1', 7: '6.1', 8: '7.1' }[n] || (n ? n + ' ch' : ''));
  const vName = (codec, height, width, extra) => [resName(height, width), VCODECS[codec] || String(codec || '').toUpperCase(), extra].filter(Boolean).join(' · ');
  const aName = a => {
    if (!a) return '';
    const codec = a.codec === 'dca' && /ma|hd/i.test(a.profile || '') ? 'DTS-HD MA' : ACODECS[a.codec] || String(a.codec || '').toUpperCase();
    const atmos = /atmos/i.test((a.displayTitle || '') + ' ' + (a.extendedDisplayTitle || '')) ? ' Atmos' : '';
    return codec + atmos + ' ' + chName(a.channels);
  };
  let tagSession = null;
  let tagAt = 0;

  async function renderTags() {
    const on = pref('streamTags') && media && part && item.type !== 'clip' && item.subtype !== 'trailer';
    toggleClass(osdTags, 'hidden', !on);
    if (!on) return;
    const v = streamsOf(part, 1)[0] || {};
    const hdr = v.DOVIPresent ? 'Dolby Vision' : /pq|hlg|smpte2084/i.test(v.colorTrc || '') ? 'HDR' : '';
    const fileVideo = vName(v.codec || media.videoCodec, v.height || media.height, v.width || media.width, hdr);
    let video = { text: fileVideo };
    let audio = { text: aName(mode === 'direct' ? playedAudio() : audioStream) };
    if (mode === 'hls') {
      if (Date.now() - tagAt > 5000) {
        tagAt = Date.now();
        const mc = await srv().get('/transcode/sessions').catch(() => ({}));
        tagSession = (mc.TranscodeSession || []).find(s => s.key && s.key.indexOf(playSession) !== -1) || null;
        if (!alive) return;
      }
      const t = tagSession;
      // The session may not say the new size: the quality it was asked for, no bigger than the file.
      const asked = +String(limitNow().resolution || '').split('x')[1] || 0;
      const height = t && (+t.height || Math.min(asked || Infinity, v.height || media.height || Infinity));
      if (t && t.videoDecision === 'transcode') video = { text: vName(t.videoCodec, isFinite(height) ? height : 0, +t.width || 0, ''), conv: fileVideo };
      if (t && t.audioDecision === 'transcode') {
        audio = { text: aName({ codec: t.audioCodec, channels: t.audioChannels }), conv: aName(audioStream) };
      }
    }
    const audioLang = audioStream && audioStream.language ? audioStream.language + ' · ' : '';
    if (audio.text) audio = Object.assign({}, audio, { text: audioLang + audio.text });
    const subLang = subStream ? (subStream.language || subStream.displayTitle || 'On') : 'Off';
    const subTag = { text: 'CC · ' + subLang };
    osdTags.innerHTML = '';
    [video, audio, subTag].forEach(x => {
      if (!x.text) return;
      const tag = h('span', 'osd-tag' + (x.conv ? ' conv' : ''), osdTags);
      tag.textContent = x.text + (x.conv ? '  ·  converted from ' + x.conv : '');
    });
  }

  // --- Playback info: what's actually playing (direct or converted, codecs,
  // resolution, bitrate), with the server's decisions while it converts.

  function setInfo(on) {
    store.set('playbackInfo', on);
    toggleClass(infoEl, 'hidden', !on);
    clearInterval(infoTimer);
    if (on) { renderInfo(); infoTimer = setInterval(renderInfo, 3000); }
  }

  const kbps = n => (n >= 1000 ? (n / 1000).toFixed(1) + ' Mbps' : n + ' kbps');

  async function renderInfo() {
    if (!media || !part) return;
    const v = streamsOf(part, 1)[0] || {};
    const lines = [];
    const add = (k, val) => { if (val) lines.push([k, val]); };
    add('Playback', mode === 'direct' ? 'Direct play' : 'Converted by Plex');
    add('File', [media.container && media.container.toUpperCase(), media.bitrate && kbps(media.bitrate)].filter(Boolean).join('  ·  '));
    add('Video', [String(v.codec || media.videoCodec || '').toUpperCase(), v.width && v.height ? v.width + '×' + v.height : '',
      v.frameRate ? Math.round(v.frameRate * 100) / 100 + ' fps' : '', v.DOVIPresent ? 'Dolby Vision' : /pq|hlg|smpte2084/i.test(v.colorTrc || '') ? 'HDR' : ''].filter(Boolean).join('  ·  '));
    const audio = mode === 'direct' ? playedAudio() : audioStream;
    add('Audio', audio ? [audio.displayTitle || audio.codec, audio.language].filter(Boolean).join('  ·  ') +
      (audio !== audioStream ? '  (TV can\'t play ' + String(audioStream.codec).toUpperCase() + ')' : '') : 'None');
    add('Subtitles', subStream ? subtitleLabel(subStream) : 'Off');
    add('Quality', limitNow().label);
    add('Server', { local: 'Your network', remote: 'Remote', relay: 'Plex relay' }[connectionKind(srv().uri)]);
    if (mode === 'hls') {
      try {
        const mc = await srv().get('/transcode/sessions');
        const t = (mc.TranscodeSession || []).find(s => s.key && s.key.indexOf(playSession) !== -1);
        if (t) {
          add('Video stream', (t.videoDecision === 'copy' ? 'Copied' : 'Converted') + (t.videoCodec ? ' to ' + t.videoCodec.toUpperCase() : '') + (t.width ? '  ·  ' + t.width + '×' + t.height : ''));
          add('Audio stream', (t.audioDecision === 'copy' ? 'Copied' : 'Converted') + (t.audioCodec ? ' to ' + t.audioCodec.toUpperCase() : '') + (t.audioChannels ? '  ·  ' + t.audioChannels + ' ch' : ''));
          add('Server speed', t.speed ? Number(t.speed).toFixed(1) + '× real time' + (t.throttled ? ' (ahead, resting)' : '') : '');
        }
      } catch (e) { /* the rest still shows */ }
    }
    if (infoEl.classList.contains('hidden')) return;
    infoEl.innerHTML = '';
    h('div', 'pi-title', infoEl).textContent = 'Playback info';
    lines.forEach(([k, val]) => {
      const row = h('div', 'pi-row', infoEl);
      h('span', 'pi-k', row).textContent = k;
      h('span', 'pi-v', row).textContent = val;
    });
  }

  // Another quality for this video, as in Plex's own apps: the original,
  // Convert automatically, and the rungs below this file's bitrate and size.
  // Reopens at the current position once one is picked.
  function pickQuality() {
    const limit = limitNow();
    const fits = !limit.kbps || !media.bitrate || media.bitrate <= limit.kbps;
    const current = quality === CONVERT ? CONVERT : fits ? 'original' : limit.kbps;
    const choice = (id, label) => ({
      label,
      icon: '',
      on: id === current,
      run: () => {
        if (id === current && id !== CONVERT) return;
        setQuality(id).catch(e => failed(e.message));
      },
    });
    showMenu({
      title: 'Quality',
      anchor: ctlEls[OPT_CTL],
      above: true,
      items: [choice('original', originalLabel(media)), choice(CONVERT, streamLimit(CONVERT, srv().uri, convertKbps).label)]
        .concat(rungsFor(media).map(q => choice(q.id, q.label))),
      onClose: osdResume,
    });
  }

  async function setQuality(id) {
    quality = id;
    convertKbps = undefined;
    const refresh = () => { panelLists[0] = optionRows(); renderPanel(); };
    refresh();
    if (!alive || !started) return;
    if (id === CONVERT) {
      // Measure with the player closed, or the video's own download shares the link.
      const gen = ++openGen;
      const at = position;
      started = false;
      toggleClass(spinner, 'on', true);
      player.close();
      const link = await srv().linkSpeed(part);
      if (!alive || gen !== openGen) return;
      convertKbps = convertCap(media, link);
      log('link', link, 'kbps → ' + limitNow().label);
      refresh();
      mode = decideMode();
      triedFallback = false;
      return open(at);
    }
    mode = decideMode();
    triedFallback = false;
    return open(position);
  }

  function setChannels(dir) {
    const keys = Object.keys(AUDIO_CHANNELS);
    setPref('audioChannels', keys[(keys.indexOf(String(pref('audioChannels'))) + dir + keys.length) % keys.length]);
    if (!alive || !started) return;
    const next = decideMode();
    if (next === 'direct' && mode === 'direct') return;
    mode = next;
    triedFallback = false;
    open(position).catch(e => failed(e.message));
  }

  function closePanel() {
    searchToken++;
    panel.classList.add('hidden');
    toggleClass(el, 'side-on', false);
    toggleClass(el, 'side-wide', false);
    previewSubs(false);
    osdResume();
  }

  // The TV's language and English first, then the file's languages, then the rest.
  function searchLanguages() {
    const names = Object.assign({}, LANGUAGES);
    const codes = [(navigator.language || '').slice(0, 2), 'en'];
    streamsOf(part, 2).concat(streamsOf(part, 3)).forEach(s => {
      const c = (s.languageTag || '').slice(0, 2);
      if (!c) return;
      codes.push(c);
      if (!names[c] && s.language) names[c] = s.language;
    });
    codes.push.apply(codes, Object.keys(LANGUAGES));
    return codes.filter((c, i) => c && names[c] && codes.indexOf(c) === i).map(c => ({ code: c, name: names[c] }));
  }

  function openSearch() {
    clearTimeout(osdTimer);
    showMenu({
      title: 'Search subtitles',
      anchor: ctlEls[SUB_CTL],
      above: true,
      oneLine: true,
      items: searchLanguages().map(l => ({ label: l.name, icon: '', run: () => runSearch(l) })),
      onClose: osdResume,
    });
  }

  async function runSearch(lang) {
    const token = ++searchToken;
    clearTimeout(osdTimer);
    const loading = showMenu({
      title: 'Subtitles · ' + lang.name,
      anchor: ctlEls[SUB_CTL],
      above: true,
      oneLine: true,
      items: [{ label: 'Searching…', stay: true, run: () => {} }],
      onClose: () => { searchToken++; if (el.classList.contains('osd-on')) showOsd(); },
    });
    let results = null;
    try {
      results = await srv().searchSubtitles(item.ratingKey, lang.code);
    } catch (e) {
      warn('subtitle search failed', e.message);
    }
    if (token !== searchToken) return;
    loading.close();
    clearTimeout(osdTimer);
    const items = !results ? [{ label: 'Search failed', icon: '', run: () => openSearch() }]
      : !results.length ? [{ label: 'Nothing found', icon: '', run: () => openSearch() }]
      : results.map(r => ({
        label: (r.hearingImpaired ? '[SDH]  ' : '') + (r.title || r.displayTitle),
        icon: '',
        run: () => download({ result: r }),
      }));
    showMenu({
      title: 'Subtitles · ' + lang.name,
      anchor: ctlEls[SUB_CTL],
      above: true,
      oneLine: true,
      items,
      onClose: osdResume,
    });
  }

  // The server downloads the file and adds it to the part as an external
  // stream; reload the metadata until it shows up, then select it.
  async function download(opt) {
    const token = ++searchToken;
    const server = srv();
    const before = streamsOf(part, 3).map(s => s.id);
    clearTimeout(osdTimer);
    const busy = showMenu({
      title: 'Subtitles',
      anchor: ctlEls[SUB_CTL],
      above: true,
      oneLine: true,
      items: [{ label: 'Downloading…', icon: '', stay: true, run: () => {} }],
      onClose: () => { searchToken++; if (el.classList.contains('osd-on')) showOsd(); },
    });
    try {
      await server.downloadSubtitle(item.ratingKey, opt.result);
      let added = null;
      for (let i = 0; i < 6 && !added; i++) {
        if (i) await new Promise(r => setTimeout(r, 1000));
        const full = await server.metadata(item.ratingKey, { markers: true });
        const fresh = [].concat.apply([], (full.Media || []).map(m => m.Part || [])).find(p => p.id === part.id);
        added = fresh && streamsOf(fresh, 3).find(s => before.indexOf(s.id) === -1);
        if (added) adoptPart(full, fresh);
      }
      if (token !== searchToken || !alive) return;
      if (!added) throw new Error('the new subtitle never appeared');
      busy.close();
      log('subtitle downloaded', added.displayTitle, added.title || '');
      choose(1, { stream: added });
    } catch (e) {
      warn('subtitle download failed', e.message);
      if (token !== searchToken) return;
      busy.close();
      clearTimeout(osdTimer);
      showMenu({
        title: 'Subtitles',
        anchor: ctlEls[SUB_CTL],
        above: true,
        oneLine: true,
        items: [{ label: 'Download failed', icon: '', run: () => openSubtitles() }],
        onClose: osdResume,
      });
    }
  }

  // Swap in reloaded metadata, keeping the current stream choices.
  function adoptPart(full, fresh) {
    const same = (list, s) => (s && list.find(x => x.id === s.id)) || s;
    item = full;
    media = (full.Media || []).find(m => (m.Part || []).indexOf(fresh) !== -1) || media;
    mediaIdx = Math.max(0, (full.Media || []).indexOf(media));
    part = fresh;
    audioStream = same(streamsOf(part, 2), audioStream);
    subStream = same(streamsOf(part, 3), subStream);
  }

  function renderPanel() {
    panel.innerHTML = '';
    toggleClass(panel, 'searching', panelMode === 'search');
    toggleClass(panel, 'options', panelMode === 'options' || panelMode === 'fonts');
    panelHeads.forEach((head, c) => {
      const col = h('div', 'tracks-col', panel);
      const headEl = h('div', 'tracks-head', col);
      headEl.innerHTML = head.icon;
      h('span', '', headEl).textContent = head.name;
      // Long lists scroll: show a window of rows around the focused one.
      const list = panelLists[c];
      const first = Math.max(0, Math.min(panelIndex[c] - (PANEL_ROWS >> 1), list.length - PANEL_ROWS));
      list.slice(first, first + PANEL_ROWS).forEach((opt, j) => {
        const i = first + j;
        if (opt.heading) { h('div', 'tracks-group', col).textContent = opt.heading; return; }
        const row = h('div', 'tracks-opt', col);
        if (opt.font) row.style.fontFamily = opt.font;
        if (opt.step || opt.pick) {
          h('span', 'opt-label', row).textContent = opt.label;
          h('span', 'opt-value', row).textContent = opt.value;
        } else {
          row.textContent = opt.label;
        }
        toggleClass(row, 'on', !!opt.on);
        toggleClass(row, 'status', !!opt.status);
        toggleClass(row, 'focus', c === panelCol && i === panelIndex[c]);
      });
    });
    const focused = panelLists[panelCol][panelIndex[panelCol]] || {};
    h('div', 'tracks-hint', panel).textContent = panelMode === 'fonts' ? '▲ ▼ Try   OK Choose   Back Cancel'
      : panelMode === 'options' ? (focused.reset ? '◀ Earlier   ▶ Later   OK Reset' : focused.pick ? 'OK Choose' : '◀ ▶ Change   OK Next') + '   Back Close'
      : panelMode === 'search' ? '◀ ▶ Column   OK Choose   Back Return'
        : '◀ ▶ Audio / Subtitles   OK Choose   Back Close';
    if (panelMode === 'options' || panelMode === 'fonts') previewSubs(panelMode === 'fonts' || !!focused.subs);
  }

  async function choose(col, opt) {
    const server = srv();
    if (col === 1) {
      endRewindSubs(true); // your pick stands
      userDisabledSubs = !opt.stream;
    }
    if (col === 0) audioStream = opt.stream;
    else subStream = opt.stream;
    renderTags();
    recordChoice(item); // this episode keeps it, whatever the show's choice
    server.selectStreams(part.id, {
      audioStreamID: audioStream ? audioStream.id : undefined,
      subtitleStreamID: subStream ? subStream.id : 0,
    });
    closePanel();
    const wanted = decideMode();
    if (wanted === 'direct' && mode === 'direct' && applyTracks()) {
      syncSidecar();
      syncPicture();
      syncText();
    } else if (mode === 'hls' && wanted === 'hls' && col === 1 && (isSidecarText(subStream) || isPicture(subStream, media) || isFileText(subStream, media)) && !burned) {
      syncSidecar();
      syncPicture();
      syncText();
    } else {
      // A subtitle the TV doesn't list (see applyTracks): Plex burns it in.
      mode = wanted === 'direct' && mode === 'direct' ? 'hls' : wanted;
      triedFallback = false;
      await open(position).catch(e => failed(e.message));
    }
  }

  function panelKey(action) {
    if (panelMode === 'fonts') return fontsKey(action);
    if (action === 'back') {
      if (panelMode === 'search') { closePanel(); openSubtitles(); }
      else closePanel();
      return true;
    }
    if (panelMode === 'options') return optionsKey(action);
    if (action === 'up' && panelIndex[panelCol] === 0) return true;
    if (action === 'left' || action === 'right') {
      panelCol = Math.max(0, Math.min(panelLists.length - 1, panelCol + (action === 'left' ? -1 : 1)));
    }
    if (action === 'up') panelIndex[panelCol]--;
    if (action === 'down') panelIndex[panelCol] = Math.min(panelLists[panelCol].length - 1, panelIndex[panelCol] + 1);
    if (action === 'enter') {
      const opt = panelLists[panelCol][panelIndex[panelCol]];
      if (!opt || opt.status) return true;
      if (opt.search) openSearch();
      else if (opt.lang) runSearch(opt);
      else if (opt.result) download(opt);
      else choose(panelCol, opt);
      return true;
    }
    renderPanel();
    return true;
  }

  function optionsKey(action) {
    const list = panelLists[0];
    const opt = list[panelIndex[0]];
    if (action === 'up' || action === 'down') {
      // Skip headings; stop at the ends.
      let i = panelIndex[0] + (action === 'up' ? -1 : 1);
      while (list[i] && list[i].heading) i += action === 'up' ? -1 : 1;
      if (list[i]) panelIndex[0] = i;
    } else if (opt.pick && (action === 'enter' || !opt.step)) {
      opt.pick();
      if (panelMode !== 'options') return true;
    } else if (action === 'left' || action === 'right') {
      opt.step(action === 'left' ? -1 : 1);
    } else if (action === 'enter') {
      if (opt.reset) opt.reset(); else opt.step(1);
    } else {
      return true;
    }
    panelLists[0] = optionRows();
    renderPanel();
    return true;
  }

  // --- Ending -----------------------------------------------------------

  async function nextEpisode() {
    const server = srv();
    const eps = await server.children(item.parentRatingKey);
    const i = eps.findIndex(e => e.ratingKey === item.ratingKey);
    if (i >= 0 && i < eps.length - 1) return eps[i + 1];
    const seasons = (await server.children(item.grandparentRatingKey)).filter(s => s.type === 'season');
    const si = seasons.findIndex(s => s.ratingKey === item.parentRatingKey);
    if (si >= 0 && si < seasons.length - 1) return (await server.children(seasons[si + 1].ratingKey))[0] || null;
    return null;
  }

  // Up next: a card with the next episode (or shuffle pick). It comes up when
  // the final credits start ('credits': the video keeps playing, Back hides
  // it) and when the video ends ('end': Back stops). Autoplay counts down
  // from the setting; when it's off the card just offers the next one.
  let upnextState = 'none';
  let upnextDismissed = false;
  let noNext = false;
  let nextLoad = null;

  function loadNext() {
    if (!nextLoad) {
      nextLoad = queue.length ? Promise.resolve(queue[0])
        : item.type === 'episode' ? nextEpisode().catch(() => null) : Promise.resolve(null);
    }
    return nextLoad;
  }

  async function showUpnext(ending) {
    upnextState = ending ? 'end' : 'credits';
    nextItem = await loadNext();
    if (!alive || upnextState === 'none') return;
    if (!nextItem) {
      noNext = true;
      upnextState = 'none';
      if (ending) exit(); else updateSkip(position);
      return;
    }
    clearInterval(upnextTimer);
    // Passout protection: after hours of autoplay with no key press, ask
    // instead of playing on.
    const asleep = isAsleep();
    const seconds = asleep ? 0 : pref('autoplay');
    let left = seconds;
    const ep = nextItem.type === 'episode';
    upnext.innerHTML = '';
    const img = h('img', 'upnext-img', upnext);
    img.alt = '';
    const art = ep ? nextItem.thumb : nextItem.art || nextItem.thumb;
    if (art) img.src = srv().image(art, 384, 216, ep && spoilerPicture(nextItem) ? spoilerBlur(384) : undefined);
    const text = h('div', 'upnext-text', upnext);
    const label = h('div', 'upnext-label', text);
    h('div', 'upnext-title', text).textContent = ep ? nextItem.grandparentTitle || nextItem.title : nextItem.title;
    h('div', 'upnext-sub', text).textContent = ep ? episodeLabel(nextItem) + '  ' + episodeTitle(nextItem) : String(nextItem.year || '');
    h('div', 'upnext-hint', text).textContent = asleep ? 'Still watching? OK to keep going · Back to stop'
      : 'OK to play now · Back to ' + (ending ? 'stop' : 'keep watching');
    const fill = h('i', '', h('div', 'upnext-bar', upnext));
    const render = () => {
      setText(label, asleep ? 'Still watching?' : seconds ? 'Up next in ' + left : 'Up next');
      setTransform(fill, 'scaleX(' + (seconds ? (seconds - left) / seconds : 0).toFixed(3) + ')');
    };
    render();
    toggleClass(upnext, 'hidden', false);
    if (!seconds) return;
    upnextTimer = setInterval(() => {
      left--;
      render();
      if (left <= 0) {
        countAutoplay();
        playNext();
      }
    }, 1000);
  }

  // An episode started without a key press counts toward "Still watching?".
  function countAutoplay() {
    if (autoRun.keyAt !== lastKeyAt()) autoRun = { count: 0, keyAt: lastKeyAt() };
    autoRun.count++;
  }

  function isAsleep() {
    const hours = pref('stillWatching');
    const episodes = pref('stillWatchingEpisodes');
    return (!!hours && Date.now() - lastKeyAt() > hours * 3600000) ||
      (!!episodes && autoRun.keyAt === lastKeyAt() && autoRun.count >= episodes);
  }

  function hideUpnext() {
    clearInterval(upnextTimer);
    upnextState = 'none';
    toggleClass(upnext, 'hidden', true);
  }

  async function finished() {
    position = duration;
    report('stopped');
    clearInterval(timelineTimer);
    clearInterval(cueTimer);
    clearInterval(pictureTimer);
    pictureSubs.stop();
    clearInterval(textTimer);
    textSubs.stop();
    stopSubStream();
    clearTimeout(subTimer);
    clearSubs();
    player.close();
    hideUpnext();
    if (preroll) { nextPreroll(false); return; }
    if (item.type === 'episode' && item.grandparentRatingKey && getRewatch(item)) {
      const showRef = { ratingKey: item.grandparentRatingKey, type: 'show', $srv: item.$srv };
      loadNext().then(n => {
        if (n && n.ratingKey) setRewatch(showRef, n.ratingKey);
        else clearRewatch(showRef);
      }).catch(() => {});
    }
    if (!queue.length && item.type !== 'episode') { exit(); return; }
    showUpnext(true);
  }

  function playNext() {
    clearInterval(upnextTimer);
    if (item.type === 'episode' && item.grandparentRatingKey && nextItem && getRewatch(item)) {
      setRewatch({ ratingKey: item.grandparentRatingKey, type: 'show', $srv: item.$srv }, nextItem.ratingKey);
    }
    router.replace(PlayerScreen(nextItem, { offset: 0, queue: queue.slice(1) }));
  }

  function exit() {
    router.back();
  }

  function teardown() {
    if (!alive) return;
    alive = false;
    if (started && position < duration) report('stopped');
    [seekTimer, osdTimer, subTimer, thumbTimer, pauseBadgeTimer].forEach(clearTimeout);
    clearInterval(clockTimer);
    clearInterval(infoTimer);
    clearInterval(timelineTimer);
    clearInterval(upnextTimer);
    clearInterval(cueTimer);
    clearInterval(pictureTimer);
    pictureSubs.destroy();
    toggleClass(document.documentElement, 'osd-up', false);
    clearInterval(textTimer);
    textSubs.stop();
    stopSubStream();
    player.destroy();
    if (burned !== undefined) srv().stopTranscode(playSession);
    document.documentElement.classList.remove('playing');
    setScreenSaver(true);
    document.removeEventListener('visibilitychange', onVisibility);
  }

  function onVisibility() {
    if (document.hidden) {
      if (started && !paused) togglePause();
      player.suspend();
    } else {
      player.restore();
    }
  }

  return {
    el,
    name: 'player',
    onShow() {
      stopBackgroundMusic();
      stopTheme(true);
      document.documentElement.classList.add('playing');
      setScreenSaver(false);
      document.addEventListener('visibilitychange', onVisibility);
      renderTitles();
      if (!started) start();
    },
    onKey(action) {
      if (stoppedByServer) {
        if (action === 'enter' || action === 'back' || action === 'stop') exit();
        return true;
      }
      if (upnextState === 'end') {
        if (action === 'enter' && nextItem) { playNext(); return true; }
        if (action === 'back' || action === 'stop') { exit(); return true; }
        return true;
      }
      // During the credits the card takes OK and Back; everything else still
      // works on the video.
      if (upnextState === 'credits' && !upnext.classList.contains('hidden') && panel.classList.contains('hidden')
          && chapterStrip.classList.contains('hidden') && queueStrip.classList.contains('hidden') && ctlIndex < 0 && seekTarget == null) {
        if (action === 'enter') { playNext(); return true; }
        if (action === 'back') { upnextDismissed = true; hideUpnext(); return true; }
      }
      if (!panel.classList.contains('hidden')) return panelKey(action);
      if (!chapterStrip.classList.contains('hidden')) return chapterKey(action);
      if (!queueStrip.classList.contains('hidden')) return queueKey(action);
      // In the cast (paused): ◀▶ along it, OK opens the person, ▼ or Back leaves it.
      if (castIndex >= 0 && paused && el.classList.contains('osd-on')) {
        if (action === 'left' || action === 'right') focusCast(Math.max(0, castIndex + (action === 'left' ? -1 : 1)));
        else if (action === 'enter') pickCast();
        else if (action === 'down' || action === 'back') focusCast(-1);
        else if (action === 'playpause' || action === 'play') { focusCast(-1); togglePause(); }
        showOsd(paused);
        return true;
      }
      if (ctlIndex >= 0 && el.classList.contains('osd-on')) {
        if (action === 'left' || action === 'right') {
          const dir = action === 'left' ? -1 : 1;
          let next = ctlIndex + dir;
          while (CONTROLS[next] && CONTROLS[next].hidden) next += dir;
          if (CONTROLS[next]) ctlIndex = next;
          showOsd(paused);
          return true;
        }
        if (action === 'enter') { CONTROLS[ctlIndex].run(); return true; }
        if (action === 'back' || action === 'up') {
          ctlIndex = -1;
          showOsd(paused);
          return true;
        }
        if (action === 'down') {
          if (chapters.length) openChapters();
          return true;
        }
      }
      if (skipFor && seekTarget == null) {
        if (action === 'enter') { skip(); return true; }
        if (action === 'back' && !el.classList.contains('osd-on')) {
          skipFor.dismissed = true;
          updateSkip(position);
          return true;
        }
      }
      switch (action) {
        case 'enter':
          if (seekTarget != null) commitSeek();
          else if (el.classList.contains('osd-on') || paused) togglePause();
          else showOsd();
          return true;
        case 'playpause': if (seekTarget != null) commitSeek(); else togglePause(); return true;
        case 'play': if (paused) togglePause(); return true;
        case 'pause': if (!paused) togglePause(); return true;
        case 'left': case 'rw': seekBy(-1); return true;
        case 'right': case 'ff': seekBy(1); return true;
        case 'up':
          // Paused, with the controls up: ▲ goes into the cast.
          if (paused && seekTarget == null && cast.length && el.classList.contains('osd-on')) { focusCast(0); showOsd(true); return true; }
          showOsd(paused);
          return true;
        case 'info': showOsd(); return true;
        case 'down':
          // ▼ goes to the control row (showing the OSD first if needed).
          if (seekTarget == null) ctlIndex = PLAY_CTL;
          showOsd(paused);
          return true;
        case 'pageup': stepChapter(1); return true;
        case 'pagedown': stepChapter(-1); return true;
        case 'stop': exit(); return true;
        case 'back':
          if (seekTarget != null) { seekTarget = null; toggleClass(el, 'seeking', false); renderProgress(position); showOsd(); return true; }
          if (el.classList.contains('osd-on') && !paused) { hideOsd(); return true; }
          if (preroll) { nextPreroll(true); return true; } // a trailer: Back goes on to the movie
          exit();
          return true;
      }
      return true;
    },
    onHide() {},
    destroy: teardown,
  };
}

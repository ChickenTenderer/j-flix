// Insights (ideas from StreamPilot and Tautulli):
// what's been watched, from the server's own watch history, in four sections
// stepped through with ▲▼. Overview: the totals, plays over the period
// (films and episodes), and who watched most (Everyone). Top: the shows and
// films. When: hour of day, weekday and the last twelve months. What:
// genres, decades, studios. ◀▶ pick the period or Just me / Everyone at the
// top, OK applies it; Diary at the end opens the films watched, day by day
// (screens/diary.js). The history is the server owner's to read.
import { h, setTransform, toggleClass } from '../util/dom.js';
import { useAmbience } from '../ui/backdrop.js';
import { TopNav } from '../ui/topnav.js';
import { showMenu } from '../ui/menu.js';
import * as icons from '../ui/icons.js';
import { session } from '../session.js';
import { cachedHomeUsers, homeToken } from '../homeUsers.js';
import { knownUsers, cachedKnownUsers, cachedAvatar } from '../plex/auth.js';
import { load as loadImage } from '../ui/images.js';
import { error } from '../util/log.js';
import { W, H } from '../util/screen.js';

const PERIODS = [['week', '7 days'], ['month', '30 days'], ['quarter', '90 days'], ['year', 'This year'], ['all', 'All time']];
const MEDIA = [['all', 'All media'], ['movie', 'Movies'], ['episode', 'TV shows'], ['track', 'Music']];
const SECTIONS = ['Overview', 'Top', 'People', 'When', 'What', 'Leaderboard'];
const LB_PAGE = 9;
// What the Overview's changes are measured against, by period.
const PRIOR_WINDOW = { week: 'the 7 days before', month: 'the 30 days before', quarter: 'the 90 days before', year: 'last year' };
// The charts' colours, whatever the theme: films, episodes and tracks always
// the same three (told apart by colour-blind eyes on dark backgrounds), each
// single-series chart one hue.
const INK = { films: '#338CED', episodes: '#E76624', tracks: '#9887EF', time: '#00A888', genres: '#9887EF', decades: '#D28E05', studios: '#E24D8B', hours: '#0AAC23' };
const PAGE_TOP = 240;
const PAGE_H = 820;      // leaves ~20px at the bottom so the next page peeks in
const PAGE_W = W - 204;  // full usable width inside the 102px page margins
const PAGE = 1000;       // history entries per request
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const keyOf = v => { const k = String(v == null ? '' : v).split('/').pop(); return /^\d+$/.test(k) ? k : null; };
const hoursText = x => (x >= 10 ? Math.round(x) : x.toFixed(1));
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

// Plex keeps no flag for a title marked watched by hand, so a run of them
// ticked off together lands as plays seconds apart. Movies and episodes of one
// account, each within BULK_GAP of the last, in a run of BULK_RUN or more, are
// dropped. A real play is never this close to the one before it (an episode
// lasts as long as its runtime), so the run is what gives them away.
const BULK_GAP = 120;  // seconds
const BULK_RUN = 3;
function dropBulkMarks(plays) {
  const byAccount = {};
  plays.forEach((p, i) => {
    if (p.type !== 'movie' && p.type !== 'episode') return;
    (byAccount[p.accountID] = byAccount[p.accountID] || []).push(i);
  });
  const drop = new Set();
  Object.keys(byAccount).forEach(id => {
    const idx = byAccount[id].sort((a, b) => plays[a].viewedAt - plays[b].viewedAt);
    let run = [];
    const flush = () => { if (run.length >= BULK_RUN) run.forEach(i => drop.add(i)); run = []; };
    idx.forEach(i => {
      if (run.length && plays[i].viewedAt - plays[run[run.length - 1]].viewedAt > BULK_GAP) flush();
      run.push(i);
    });
    flush();
  });
  return plays.filter((p, i) => !drop.has(i));
}

function since(period) {
  const now = new Date();
  switch (period) {
    case 'week': return now.getTime() / 1000 - 7 * 86400;
    case 'month': return now.getTime() / 1000 - 30 * 86400;
    case 'quarter': return now.getTime() / 1000 - 90 * 86400;
    case 'year': return new Date(now.getFullYear(), 0, 1).getTime() / 1000;
    default: return 0;
  }
}

// The window the period is compared with: the same length just before it, or
// last year for This year. null for All time (there is nothing before it).
function previousSince(period) {
  if (period === 'all') return null;
  if (period === 'year') return new Date(new Date().getFullYear() - 1, 0, 1).getTime() / 1000;
  const now = Date.now() / 1000;
  const from = since(period);
  return from - (now - from);
}

// Plays over the period, films and episodes apart: by day for a week or a
// month, by week for 90 days, by month for the year, and all time by month
// (by year when it's over three years). [{ label, movies, episodes }]
function timeline(plays, period) {
  const now = new Date();
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let starts = [];
  let label;
  let unit = 'day';
  if (period === 'week' || period === 'month') {
    const n = period === 'week' ? 7 : 30;
    for (let i = n - 1; i >= 0; i--) starts.push(new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() - i));
    label = d => (period === 'week' ? DAYS[d.getDay()] : d.getDate() + ' ' + MONTHS[d.getMonth()]);
  } else if (period === 'quarter') {
    unit = 'week';
    const monday = new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() - (day0.getDay() + 6) % 7);
    for (let i = 12; i >= 0; i--) starts.push(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * i));
    label = d => d.getDate() + ' ' + MONTHS[d.getMonth()];
  } else if (period === 'year') {
    unit = 'month';
    for (let m = 0; m <= now.getMonth(); m++) starts.push(new Date(now.getFullYear(), m, 1));
    label = d => MONTHS[d.getMonth()];
  } else {
    const first = new Date(Math.min.apply(null, plays.map(p => p.viewedAt * 1000).concat([now.getTime()])));
    unit = now.getFullYear() - first.getFullYear() >= 3 ? 'year' : 'month';
    let d = unit === 'year' ? new Date(first.getFullYear(), 0, 1) : new Date(first.getFullYear(), first.getMonth(), 1);
    while (d <= now && starts.length < 48) {
      starts.push(d);
      d = unit === 'year' ? new Date(d.getFullYear() + 1, 0, 1) : new Date(d.getFullYear(), d.getMonth() + 1, 1);
    }
    label = x => (unit === 'year' ? String(x.getFullYear()) : MONTHS[x.getMonth()] + ' ' + String(x.getFullYear()).slice(2));
  }
  const out = starts.map(d => ({ label: label(d), movies: 0, episodes: 0, tracks: 0 }));
  plays.forEach(p => {
    const at = p.viewedAt * 1000;
    let i = -1;
    for (let k = starts.length - 1; k >= 0; k--) if (starts[k].getTime() <= at) { i = k; break; }
    if (i < 0) return;
    if (p.type === 'movie') out[i].movies++;
    else if (p.type === 'track') out[i].tracks++;
    else out[i].episodes++;
  });
  return { buckets: out, unit };
}

// Monthly plays: the last twelve months, or every month since the first play
// when allTime is true.
function lastMonths(plays, allTime = false) {
  const now = new Date();
  const starts = [];
  if (allTime && plays.length) {
    const first = new Date(Math.min.apply(null, plays.map(p => p.viewedAt * 1000)));
    for (let d = new Date(first.getFullYear(), first.getMonth(), 1); d <= now; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      starts.push(d);
    }
  } else {
    for (let i = 11; i >= 0; i--) starts.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  }
  const out = starts.map(d => ({
    label: allTime ? MONTHS[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2) : MONTHS[d.getMonth()],
    movies: 0, episodes: 0, tracks: 0,
  }));
  plays.forEach(p => {
    const d = new Date(p.viewedAt * 1000);
    const i = starts.findIndex(s => s.getFullYear() === d.getFullYear() && s.getMonth() === d.getMonth());
    if (i < 0) return;
    if (p.type === 'movie') out[i].movies++;
    else if (p.type === 'track') out[i].tracks++;
    else out[i].episodes++;
  });
  return out;
}

const top = (counts, n) => Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, n).map(k => [k, counts[k]]);

export function InsightsScreen({ createDiary } = {}) {
  const el = h('div', 'screen insights');
  const ambience = useAmbience();
  const pagesEl = h('div', 'ins-pages', el);
  const diaryHost = h('div', 'hidden', el);
  const head = h('div', 'ins-head under-bar', el);
  const headIcon = h('div', 'lib-title lib-icon', head);
  headIcon.innerHTML = icons.insights;
  const choicesEl = h('div', 'ins-choices', head);
  const bar = TopNav(el, { current: 'insights' });

  let period = 'month';
  let who = 'me';     // 'me', 'all', or [{ id, name }, ...]
  let media = ['movie', 'episode'];  // 'all' or ['movie', 'episode', 'track'] subset
  let pick = 1;       // 0…4 the periods, 5 who, 6 media, 7 Diary
  let section = 0;
  let inBar = false;  // focus is on the top bar (Up from the top of the page)
  let diaryMode = false; // Diary shown under Insights, keeping the filter bubbles above it
  let inDiary = false;   // focus is inside the embedded Diary list/grid
  let diaryView = null;
  let chartsDirty = false;
  let alive = true;
  let loadGen = 0;
  const details = {}; // ratingKey → the title's details (genres, year, studio, length)
  let myAccount;      // this user's account id on the server; null: not found
  let accounts = null;
  let friendList = null;
  const firstPlayCache = {};
  let libraryCache;   // the Movies library's counts (libraryCompletion); undefined until read
  const playedCache = {};  // distinct films/episodes played, by selection (everPlayed)
  let whoChip = null;
  let mediaChip = null;

  const pages = SECTIONS.map(() => h('div', 'ins-page', pagesEl));
  function setLeaderboardPages(n) {
    const want = SECTIONS.length - 1 + Math.max(1, n);
    while (pages.length < want) pages.push(h('div', 'ins-page', pagesEl));
    while (pages.length > want) { const p = pages.pop(); if (p.parentNode) p.parentNode.removeChild(p); }
    if (section >= pages.length) section = pages.length - 1;
  }

  const mediaIcon = m => (m === 'movie' ? icons.film : m === 'episode' ? icons.tv : m === 'track' ? icons.music : icons.filter);
  const hasMedia = type => media === 'all' || media.includes(type);
  const mediaLabel = () => (media === 'all' ? 'All media' : media.map(id => MEDIA.find(x => x[0] === id)[1]).join(' & '));

  function renderHead() {
    choicesEl.innerHTML = '';
    PERIODS.forEach(([id, label], i) => {
      const c = h('div', 'ins-chip', choicesEl);
      c.textContent = label;
      toggleClass(c, 'on', period === id);
      toggleClass(c, 'focus', !inBar && !inDiary && pick === i);
    });
    whoChip = h('div', 'ins-chip on ins-who', choicesEl);
    const multiWho = Array.isArray(who) && who.length > 1;
    whoChip.innerHTML = who === 'all' || multiWho ? icons.people : icons.person;
    h('span', '', whoChip).textContent = who === 'me' ? 'Just me' : who === 'all' ? 'Everyone'
      : multiWho ? who.length + ' people' : who[0].name;
    toggleClass(whoChip, 'focus', !inBar && !inDiary && pick === 5);
    mediaChip = h('div', 'ins-chip on ins-who', choicesEl);
    mediaChip.innerHTML = Array.isArray(media) && media.length === 1 ? mediaIcon(media[0]) : icons.filter;
    h('span', '', mediaChip).textContent = mediaLabel();
    toggleClass(mediaChip, 'focus', !inBar && !inDiary && pick === 6);
    if (createDiary) {
      const statsBtn = h('div', 'ins-chip ins-who', choicesEl);
      statsBtn.innerHTML = icons.insights;
      h('span', '', statsBtn).textContent = 'Stats';
      toggleClass(statsBtn, 'on', !diaryMode);
      toggleClass(statsBtn, 'focus', !inBar && !inDiary && pick === 7);
      const diaryBtn = h('div', 'ins-chip', choicesEl);
      diaryBtn.innerHTML = icons.book;
      h('span', '', diaryBtn).textContent = 'Diary';
      toggleClass(diaryBtn, 'on', diaryMode);
      toggleClass(diaryBtn, 'focus', !inBar && !inDiary && pick === 8);
    }
  }

  const activePages = () => pages.filter(p => !p.classList.contains('hidden'));

  function renderSection() {
    renderHead();
    const active = activePages();
    if (section >= active.length) section = Math.max(0, active.length - 1);
    pages.forEach(p => { toggleClass(p, 'on', false); toggleClass(p, 'peek', false); });
    if (active[section]) toggleClass(active[section], 'on', true);
    if (active[section + 1]) toggleClass(active[section + 1], 'peek', true);
    setTransform(pagesEl, 'translateY(' + (PAGE_TOP - section * PAGE_H) + 'px)');
  }

  function note(text) {
    pages.forEach((p, i) => { p.innerHTML = ''; toggleClass(p, 'hidden', i > 0); });
    h('div', 'ins-note', pages[0]).textContent = text;
    section = 0;
    renderSection();
  }

  // Wireframe of Overview (and Top peeking below it) while the history loads:
  // real headings and card spacing first, numbers and posters fill in after.
  function wireframe() {
    pages.forEach((p, i) => { p.innerHTML = ''; toggleClass(p, 'hidden', i > 1); });
    const totals = h('div', 'ins-row ins-totals', pages[0]);
    const musicOnly = hasMedia('track') && !hasMedia('movie') && !hasMedia('episode');
    const statLabels = [musicOnly ? 'hours played' : 'hours watched'];
    if (hasMedia('movie')) statLabels.push('films');
    if (hasMedia('episode')) statLabels.push('episodes');
    if (hasMedia('track') && media !== 'all') statLabels.push('tracks');
    statLabels.push('days with something on');
    statLabels.forEach(label => {
      const box = h('div', 'ins-big ins-skel', totals);
      h('div', 'ins-big-value', box).textContent = '\u2014';
      h('div', 'ins-big-label', box).textContent = label;
    });
    const facts = h('div', 'ins-row ins-gap', pages[0]);
    const factLabels = [];
    if (hasMedia('movie')) factLabels.push('Oldest film watched', 'Newest film watched', 'Movie library watched (all time)');
    if (hasMedia('episode')) factLabels.push('TV library watched (all time)');
    factLabels.forEach(label => {
      const box = h('div', 'ins-wide ins-skel', facts);
      const body = h('div', 'ins-wide-body', box);
      h('div', 'ins-wide-label', body).textContent = label;
      h('div', 'ins-wide-value', body).textContent = '\u00a0';
      h('div', 'ins-wide-sub', body).textContent = '\u00a0';
      h('div', 'ins-wide-art ins-skel', box);
    });
    if (!facts.childNodes.length) facts.style.display = 'none';
    const under = h('div', 'ins-row ins-gap', pages[0]);
    const chart = h('div', 'ins-chart', under);
    chart.style.width = PAGE_W + 'px';
    const unit = period === 'week' || period === 'month' ? 'by day' : period === 'quarter' ? 'by week' : 'by month';
    h('div', 'ins-heading', chart).textContent = 'Plays ' + unit;
    const sk = h('div', 'ins-skel-chart', chart);
    sk.style.width = PAGE_W + 'px';
    sk.style.height = '230px';
    const topTitles = [];
    if (hasMedia('episode')) topTitles.push('Top shows');
    if (hasMedia('movie')) topTitles.push('Top films');
    if (!topTitles.length && hasMedia('track')) topTitles.push('Top artists', 'Top albums');
    topTitles.forEach(title => {
      const sec = h('div', 'ins-chart', pages[1]);
      h('div', 'ins-heading', sec).textContent = title;
      const row = h('div', 'ins-row', sec);
      for (let i = 0; i < 9; i++) {
        const card = h('div', 'ins-poster', row);
        h('div', 'ins-poster-pic ins-skel', card);
        h('div', 'ins-poster-title', card).textContent = '\u00a0';
        h('div', 'ins-poster-n', card).textContent = '\u00a0';
      }
    });
    section = 0;
    renderSection();
  }

  async function getAccounts(server) {
    if (!accounts) accounts = ((await server.get('/accounts').catch(() => ({}))).Account || []);
    return accounts;
  }

  // This user's account on the server (its /accounts list, by name), else the owner's.
  async function account(server) {
    const list = await getAccounts(server);
    const name = ((session.user && session.user.title) || '').toLowerCase();
    const me = list.find(a => (a.name || '').toLowerCase() === name) || list.find(a => String(a.id) === '1');
    return me ? String(me.id) : null;
  }

  // The Movies and TV libraries: how many films/episodes there are. The server's own counts,
  // so nothing is fetched per title. Who has watched what comes from the history (everPlayed).
  async function libraryCompletion(server) {
    if (libraryCache !== undefined) return libraryCache;
    const secs = await server.sections().catch(() => []);
    const count = async (secType, mediaType) => {
      let total = 0, failed = false;
      for (const sec of secs.filter(x => x.type === secType)) {
        const path = '/library/sections/' + sec.key + '/all';
        const size = { type: mediaType, 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 0 };
        const allMc = await server.get(path, size).catch(() => null);
        if (!allMc) { failed = true; continue; }
        total += allMc.totalSize != null ? allMc.totalSize : allMc.size || 0;
      }
      if (failed || !total) return null;
      return { total };
    };
    const [movies, episodes] = await Promise.all([count('movie', 1), count('show', 4)]);
    if (!movies && !episodes) return null;
    libraryCache = { movies, episodes };
    return libraryCache;
  }

  // The distinct films (or episodes) played by the accounts in view, read from the whole history
  // (not just the period), so it can be compared across people. Kept per selection.
  async function everPlayed(server, accountID, selectedIds, type) {
    const key = (accountID || 'all') + ':' + (selectedIds ? Array.from(selectedIds).join(',') : '') + ':' + type;
    if (playedCache[key] !== undefined) return playedCache[key];
    const seen = {};
    for (let start = 0; ; start += PAGE) {
      const params = { sort: 'viewedAt:desc', 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': PAGE };
      if (accountID) params.accountID = accountID;
      const mc = await server.get('/status/sessions/history/all', params).catch(() => null);
      if (!mc) return null;
      const got = mc.Metadata || [];
      got.forEach(p => {
        if (p.type !== type) return;
        if (selectedIds && !selectedIds.has(String(p.accountID))) return;
        const k = keyOf(p.ratingKey || p.key);
        if (k) seen[k] = true;
      });
      if (got.length < PAGE) break;
    }
    playedCache[key] = Object.keys(seen).length;
    return playedCache[key];
  }

  // Titles' details, fifty at a time, three requests at once.
  async function fetchDetails(keys, server) {
    const chunks = [];
    for (let i = 0; i < keys.length; i += 50) chunks.push(keys.slice(i, i + 50));
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const c = chunks[next++];
        const mc = await server.get('/library/metadata/' + c.join(',')).catch(() => ({}));
        (mc.Metadata || []).forEach(m => { details[String(m.ratingKey)] = m; });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  async function load() {
    const gen = ++loadGen;
    const server = session.server;
    if (!pagesEl.querySelector('.ins-row')) wireframe();
    toggleClass(el, 'loading', true);
    try {
      if (who === 'me' && myAccount === undefined) myAccount = await account(server);
      const selectedIds = Array.isArray(who) && who.length > 1 ? new Set(who.map(u => u.id)) : null;
      const accountID = who === 'me' ? myAccount : who === 'all' || selectedIds ? null : who[0].id;
      const keep = p => (!selectedIds || selectedIds.has(String(p.accountID)))
        && (p.type === 'movie' || p.type === 'episode' || p.type === 'track') && hasMedia(p.type);
      // The history a page at a time, newest first, until past the period's start
      // (all time: to the first entry the server has).
      const from = since(period);
      const prevFrom = previousSince(period);
      const reach = prevFrom == null ? from : prevFrom; // how far back the history is read
      const all = [];
      for (let start = 0; ; start += PAGE) {
        const params = { sort: 'viewedAt:desc', 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': PAGE };
        if (accountID) params.accountID = accountID;
        let mc;
        try {
          mc = await server.get('/status/sessions/history/all', params);
        } catch (e) {
          if (start) break;
          if (gen === loadGen) note('The watch history is only open to the server\'s owner.');
          return;
        }
        if (gen !== loadGen || !alive) return;
        const got = mc.Metadata || [];
        all.push(...got.filter(keep));
        if (got.length < PAGE || got[got.length - 1].viewedAt < reach) break;
      }
      // Bulk marks come out of the whole read before the period is cut, so a run
      // straddling the period's start is judged in full.
      const clean = dropBulkMarks(all);
      const plays = clean.filter(p => p.viewedAt >= from);
      const prevPlays = prevFrom == null ? [] : clean.filter(p => p.viewedAt >= prevFrom && p.viewedAt < from);
      if (!plays.length) { note('Nothing watched in this time.'); return; }
      // What each play was: the film, the episode and its show, or the track and its artist/album.
      const want = {};
      plays.concat(prevPlays).forEach(p => {
        const k = keyOf(p.ratingKey || p.key);
        if (k && !details[k]) want[k] = true;
        if (p.type === 'episode' || p.type === 'track') {
          const g = keyOf(p.grandparentRatingKey || p.grandparentKey);
          if (g && !details[g]) want[g] = true;
        }
        if (p.type === 'track') {
          const par = keyOf(p.parentRatingKey || p.parentKey);
          if (par && !details[par]) want[par] = true;
        }
      });
      await fetchDetails(Object.keys(want), server);
      if (gen !== loadGen || !alive) return;
      const s = { hours: 0, movies: 0, episodes: 0, tracks: 0, hoursOfDay: new Array(24).fill(0), weekdays: new Array(7).fill(0) };
      const days = {};
      const dayPlays = {};
      const showCount = {};
      const filmCount = {};
      const artistCount = {};
      const albumCount = {};
      const genres = {};
      const decades = {};
      const studios = {};
      const directors = {};
      const actors = {};
      const writers = {};
      const contentRatings = {};
      const userRatings = {};
      plays.forEach(p => {
        const at = new Date(p.viewedAt * 1000);
        const dayNum = Math.floor(new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() / 86400000);
        days[dayNum] = at;
        dayPlays[dayNum] = (dayPlays[dayNum] || 0) + 1;
        // When in the day counts from the start: the finish time less the title's length.
        const dur = (details[keyOf(p.ratingKey || p.key)] || {}).duration || 0;
        const started = new Date(p.viewedAt * 1000 - dur);
        s.hoursOfDay[started.getHours()]++;
        s.weekdays[(at.getDay() + 6) % 7]++; // Monday first
        const k = keyOf(p.ratingKey || p.key) || '';
        const d = details[k] || {};
        s.hours += (d.duration || 0) / 3600000;
        let about = d;
        if (p.type === 'episode') {
          s.episodes++;
          const show = keyOf(p.grandparentRatingKey || p.grandparentKey);
          if (show) { showCount[show] = (showCount[show] || 0) + 1; about = details[show] || d; }
        } else if (p.type === 'track') {
          s.tracks++;
          const artist = keyOf(p.grandparentRatingKey || p.grandparentKey);
          if (artist) { artistCount[artist] = (artistCount[artist] || 0) + 1; about = details[artist] || d; }
          const album = keyOf(p.parentRatingKey || p.parentKey);
          if (album) albumCount[album] = (albumCount[album] || 0) + 1;
        } else {
          s.movies++;
          filmCount[k] = (filmCount[k] || 0) + 1;
        }
        (about.Genre || []).forEach(g => { genres[g.tag] = (genres[g.tag] || 0) + 1; });
        (about.Director || []).forEach(x => { if (x.tag) directors[x.tag] = (directors[x.tag] || 0) + 1; });
        (about.Role || []).slice(0, 5).forEach(x => { if (x.tag) actors[x.tag] = (actors[x.tag] || 0) + 1; });
        (about.Writer || []).forEach(x => { if (x.tag) writers[x.tag] = (writers[x.tag] || 0) + 1; });
        if (about.contentRating) contentRatings[about.contentRating] = (contentRatings[about.contentRating] || 0) + 1;
        if (d.userRating) {
          const stars = (Math.round(d.userRating) / 2).toFixed(d.userRating % 2 ? 1 : 0) + ' ★';
          userRatings[stars] = (userRatings[stars] || 0) + 1;
        }
        if (about.year) { const dec = Math.floor(about.year / 10) * 10 + 's'; decades[dec] = (decades[dec] || 0) + 1; }
        if (about.studio) studios[about.studio] = (studios[about.studio] || 0) + 1;
      });
      const dayNums = Object.keys(days).map(Number).sort((a, b) => a - b);
      let streak = 0, run = 0;
      dayNums.forEach((n, i) => { run = i && n === dayNums[i - 1] + 1 ? run + 1 : 1; if (run > streak) streak = run; });
      let bestDay = null;
      dayNums.forEach(n => {
        if (!bestDay || dayPlays[n] > bestDay.plays) {
          const d = days[n];
          bestDay = { plays: dayPlays[n], label: d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() };
        }
      });
      s.days = dayNums.length;
      s.streak = streak;
      s.bestDay = bestDay;
      s.avgHours = s.days ? s.hours / s.days : 0;
      const rewatchedKeys = Object.keys(filmCount).filter(k => filmCount[k] > 1).sort((a, b) => filmCount[b] - filmCount[a]);
      s.rewatched = rewatchedKeys.length;
      s.rewatchedTitles = rewatchedKeys.map(k => details[k] && details[k].title).filter(Boolean);
      // The oldest and newest films watched, by release date.
      let oldest = null;
      let newest = null;
      plays.forEach(p => {
        const d = p.type === 'movie' ? details[keyOf(p.ratingKey || p.key)] : null;
        if (!d || (!d.originallyAvailableAt && !d.year)) return;
        const date = d.originallyAvailableAt || (d.year + '-01-01');
        if (!oldest || date < oldest.date) oldest = { item: d, date, accountID: String(p.accountID) };
        if (!newest || date > newest.date) newest = { item: d, date, accountID: String(p.accountID) };
      });
      const acctList = await getAccounts(server);
      const acctName = id => (acctList.find(x => String(x.id) === id) || {}).name || '';
      if (oldest) oldest.watcher = acctName(oldest.accountID);
      if (newest) newest.watcher = acctName(newest.accountID);
      s.oldest = oldest;
      s.newest = newest;
      // The window before, for the Overview's changes (none for All time).
      s.prev = null;
      if (prevFrom != null) {
        s.prev = { hours: 0, movies: 0, episodes: 0, tracks: 0 };
        prevPlays.forEach(p => {
          const d = details[keyOf(p.ratingKey || p.key)] || {};
          s.prev.hours += (d.duration || 0) / 3600000;
          if (p.type === 'movie') s.prev.movies++;
          else if (p.type === 'episode') s.prev.episodes++;
          else if (p.type === 'track') s.prev.tracks++;
        });
      }
      const lib = await libraryCompletion(server);
      const buildLib = async (entry, type, noun) => {
        if (!entry || !entry.total) return null;
        const periodSeen = {};
        plays.forEach(p => {
          if (p.type !== type) return;
          const k = keyOf(p.ratingKey || p.key);
          if (k) periodSeen[k] = true;
        });
        const periodCount = Object.keys(periodSeen).length;
        const everSeen = await everPlayed(server, accountID, selectedIds, type);
        if (everSeen == null) return null;
        const watched = Math.min(everSeen, entry.total);
        const left = Math.max(0, entry.total - watched);
        const pct = Math.round(100 * watched / entry.total);
        const span = ((PERIODS.find(p => p[0] === period) || [null, ''])[1]).toLowerCase();
        let delta = '';
        if (period !== 'all' && periodCount > 0) {
          const dp = Math.round(100 * periodCount / entry.total);
          delta = (dp >= 1 ? '+' + dp + '%' : '+' + periodCount) + ' ' + span;
        }
        let pace = '';
        if (left > 0 && periodCount > 0) {
          const now = Date.now() / 1000;
          const spanDays = period === 'all'
            ? Math.max(1, (now - (all.length ? all[all.length - 1].viewedAt : now)) / 86400)
            : Math.max(1, (now - from) / 86400);
          const daysLeft = Math.round(left / (periodCount / spanDays));
          if (daysLeft < 60) pace = '~' + daysLeft + ' days at this pace';
          else if (daysLeft < 540) pace = '~' + Math.round(daysLeft / 30) + ' mos at this pace';
          else pace = '~' + (daysLeft / 365).toFixed(1) + ' yrs at this pace';
        }
        const note = watched + ' of ' + entry.total + ' ' + noun + (left ? ' · ' + left + ' left' : ' · complete');
        return { watched, total: entry.total, pct, delta, note, pace };
      };
      s.library = lib ? {
        movies: await buildLib(lib.movies, 'movie', 'movies'),
        episodes: await buildLib(lib.episodes, 'episode', 'episodes'),
      } : null;
      s.timeline = timeline(plays, period);
      s.months = lastMonths(clean, period === 'all');
      s.genres = top(genres, 8);
      s.decades = top(decades, Object.keys(decades).length);
      s.studios = top(studios, 6);
      s.directors = top(directors, 8);
      s.actors = top(actors, 8);
      s.writers = top(writers, 8);
      s.contentRatings = top(contentRatings, 6);
      s.userRatings = top(userRatings, 6);
      const topItems = (counts, n) => top(counts, Object.keys(counts).length)
        .map(([k, c]) => details[k] && { item: details[k], count: c })
        .filter(Boolean)
        .slice(0, n);
      s.shows = topItems(showCount, 10);
      s.films = topItems(filmCount, 10);
      s.artists = topItems(artistCount, 10);
      s.albums = topItems(albumCount, 10);
      s.users = await people(plays, server);
      if (gen !== loadGen || !alive) return;
      render(s);
    } catch (e) {
      error('insights failed', e);
      if (gen === loadGen) note('Couldn\'t read the watch history.');
    } finally {
      if (gen === loadGen) toggleClass(el, 'loading', false);
    }
  }

  // Who watched most over the period: the server's accounts by plays, with their hours.
  async function people(plays, server) {
    const list = await getAccounts(server);
    const homes = cachedHomeUsers();
    if (!friendList) friendList = await knownUsers(homeToken()).catch(() => cachedKnownUsers());
    const count = {};
    const secs = {};
    const userDays = {};
    const daySecs = {};
    const months = {};
    const films = {};
    const shows = {};
    const albums = {};
    const songs = {};
    const firstAt = {};
    plays.forEach(p => {
      const id = String(p.accountID);
      const dur = ((details[keyOf(p.ratingKey || p.key)] || {}).duration || 0) / 1000;
      count[id] = (count[id] || 0) + 1;
      secs[id] = (secs[id] || 0) + dur;
      if (!firstAt[id] || p.viewedAt < firstAt[id]) firstAt[id] = p.viewedAt;
      const at = new Date(p.viewedAt * 1000);
      const dayNum = Math.floor(new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() / 86400000);
      if (!userDays[id]) { userDays[id] = {}; daySecs[id] = {}; months[id] = {}; films[id] = {}; shows[id] = {}; albums[id] = {}; songs[id] = {}; }
      userDays[id][dayNum] = at;
      daySecs[id][dayNum] = (daySecs[id][dayNum] || 0) + dur;
      const ym = MONTHS[at.getMonth()] + ' ' + String(at.getFullYear()).slice(-2);
      months[id][ym] = (months[id][ym] || 0) + 1;
      if (p.type === 'movie') {
        const k = keyOf(p.ratingKey || p.key);
        if (k) films[id][k] = (films[id][k] || 0) + 1;
      } else if (p.type === 'episode') {
        const g = keyOf(p.grandparentRatingKey || p.grandparentKey);
        if (g) shows[id][g] = (shows[id][g] || 0) + 1;
      } else if (p.type === 'track') {
        const by = p.grandparentTitle || '';
        const named = name => (by ? name + ' (' + by + ')' : name);
        if (p.parentTitle) albums[id][named(p.parentTitle)] = (albums[id][named(p.parentTitle)] || 0) + 1;
        if (p.title) songs[id][named(p.title)] = (songs[id][named(p.title)] || 0) + 1;
      }
    });
    const bestKey = map => {
      let bk = null, bn = 0;
      Object.keys(map).forEach(k => { if (map[k] > bn) { bn = map[k]; bk = k; } });
      return bk;
    };
    const fmtGap = d => d < 1 ? '—' : d < 60 ? d + 'd' : d < 365 ? Math.round(d / 30) + ' mos' : (d / 365).toFixed(1) + ' yrs';
    const ranked = top(count, Object.keys(count).length);
    await Promise.all(ranked.map(async ([id]) => {
      if (firstPlayCache[id] !== undefined) return;
      const mc = await server.get('/status/sessions/history/all', {
        sort: 'viewedAt:asc', accountID: id, 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 1,
      }).catch(() => null);
      const first = mc && mc.Metadata && mc.Metadata[0];
      firstPlayCache[id] = first ? first.viewedAt : (firstAt[id] || null);
    }));
    return ranked.map(([id, n]) => {
      const a = list.find(x => String(x.id) === id) || {};
      const name = a.name || 'Someone';
      const low = name.toLowerCase();
      const home = homes.find(u => (u.title || '').toLowerCase() === low);
      const friend = friendList.find(u =>
        u.thumb && (
          (u.id && String(u.id) === id) ||
          [u.username, u.title, u.friendlyName, u.email].some(v => (v || '').toLowerCase() === low)
        )
      );
      const nums = Object.keys(userDays[id] || {}).map(Number).sort((x, y) => x - y);
      let streak = 0, run = 0, maxGap = 0;
      nums.forEach((d, i) => {
        run = i && d === nums[i - 1] + 1 ? run + 1 : 1;
        if (run > streak) streak = run;
        if (i) { const g = d - nums[i - 1] - 1; if (g > maxGap) maxGap = g; }
      });
      const topMonth = bestKey(months[id]);
      const topDayNum = bestKey(daySecs[id]);
      const topDayAt = topDayNum != null ? userDays[id][topDayNum] : null;
      const biggestDay = topDayAt ? (topDayAt.getDate() + ' ' + MONTHS[topDayAt.getMonth()] + ' ' + topDayAt.getFullYear() + ' (' + hoursText(daySecs[id][topDayNum] / 3600) + 'h)') : '—';
      const favFilmKey = bestKey(films[id]);
      const favShowKey = bestKey(shows[id]);
      const fp = firstPlayCache[id] != null ? firstPlayCache[id] : firstAt[id];
      const fd = fp ? new Date(fp * 1000) : null;
      const firstPlay = fd ? (fd.getDate() + ' ' + MONTHS[fd.getMonth()] + ' ' + fd.getFullYear()) : '—';
      return {
        name,
        thumb: a.thumb || (home && home.thumb) || (friend && friend.thumb),
        plays: n,
        hours: (secs[id] || 0) / 3600,
        streak,
        gap: fmtGap(maxGap),
        busyMonth: topMonth || '—',
        biggestDay,
        favFilm: (favFilmKey && details[favFilmKey] && details[favFilmKey].title) || '—',
        favShow: (favShowKey && details[favShowKey] && details[favShowKey].title) || '—',
        favAlbum: bestKey(albums[id]) || '—',
        favSong: bestKey(songs[id]) || '—',
        firstPlay,
      };
    });
  }

  // --- Drawing ----------------------------------------------------------------

  function heading(parent, text, legend) {
    const row = h('div', 'ins-heading', parent);
    h('span', '', row).textContent = text;
    if (legend) legend.forEach(([t, c]) => {
      const l = h('span', 'ins-legend', row);
      h('i', '', l).style.background = c;
      h('span', '', l).textContent = t;
    });
  }

  // The change against the window before, as "+18%": nothing to compare with, nothing shown.
  function deltaText(cur, prev) {
    if (!prev) return cur ? 'new' : null;
    const pct = Math.round((cur - prev) / prev * 100);
    return (pct > 0 ? '+' : '') + pct + '%';
  }

  function vsLast(s, cur, key) {
    if (!s.prev) return null;
    const t = deltaText(cur, s.prev[key]);
    return t && t + ' vs ' + PRIOR_WINDOW[period];
  }

  // One fact: its label, the figure, and a line under it.
  function releaseDate(item) {
    if (item.originallyAvailableAt) {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(item.originallyAvailableAt);
      if (m) return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1];
    }
    return item.year ? String(item.year) : '';
  }

  function wideCard(parent, label, value, sub, item, extra) {
    const c = h('div', 'ins-wide', parent);
    const body = h('div', 'ins-wide-body', c);
    h('div', 'ins-wide-label', body).textContent = label;
    h('div', 'ins-wide-value', body).textContent = value;
    h('div', 'ins-wide-sub', body).textContent = sub;
    if (extra) h('div', 'ins-wide-sub', body).textContent = extra;
    if (item && item.thumb && session.server) {
      const img = h('img', 'ins-wide-art', c);
      img.alt = '';
      loadImage(img, session.server.image(item.thumb, 120, 180));
    }
  }

  function libraryCard(parent, label, data, ink) {
    const c = h('div', 'ins-wide ins-lib', parent);
    const body = h('div', 'ins-wide-body', c);
    h('div', 'ins-wide-label', body).textContent = label;
    const valRow = h('div', 'ins-lib-val', body);
    h('span', 'ins-wide-value', valRow).textContent = data.pct + '%';
    if (data.delta) h('span', 'ins-lib-delta', valRow).textContent = data.delta;
    h('div', 'ins-wide-sub', body).textContent = data.note;
    if (data.pace) h('div', 'ins-wide-sub', body).textContent = data.pace;
    const bar = h('div', 'ins-lib-bar', body);
    const fill = h('div', 'ins-lib-fill', bar);
    fill.style.width = Math.max(0, Math.min(100, data.pct)) + '%';
    fill.style.background = ink;
    const r = 36;
    const circ = 2 * Math.PI * r;
    const dash = circ * (Math.max(0, Math.min(100, data.pct)) / 100);
    const ring = h('div', 'ins-lib-ring', c);
    ring.innerHTML = '<svg viewBox="0 0 92 92">'
      + '<circle cx="46" cy="46" r="' + r + '" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="8"/>'
      + '<circle cx="46" cy="46" r="' + r + '" fill="none" stroke="' + ink + '" stroke-width="8" stroke-linecap="round"'
      + ' stroke-dasharray="' + dash.toFixed(1) + ' ' + circ.toFixed(1) + '" transform="rotate(-90 46 46)"/>'
      + '</svg>';
  }

  // A total, with its icon in its chart's colour.
  function big(parent, value, label, icon, ink, delta, sub) {
    const b = h('div', 'ins-big', parent);
    const v = h('div', 'ins-big-value', b);
    v.textContent = value;
    const i = h('i', 'ins-icon', v);
    i.innerHTML = icon;
    i.style.color = ink;
    h('div', 'ins-big-label', b).textContent = label;
    if (delta) h('div', 'ins-delta', b).textContent = delta;
    if (sub) h('div', 'ins-big-sub', b).textContent = sub;
  }

  // Bars of tracks, episodes and films, a few labels under them.
  function stacked(parent, title, list, width, height) {
    if (!list || !list.some(b => b.movies + b.episodes + b.tracks)) return;
    const box = h('div', 'ins-chart', parent);
    box.style.width = width + 'px';
    const hasTracks = list.some(b => b.tracks);
    const legend = [];
    if (hasMedia('movie')) legend.push(['Films', INK.films]);
    if (hasMedia('episode')) legend.push(['Episodes', INK.episodes]);
    if (hasMedia('track') && (media !== 'all' || hasTracks)) legend.push(['Tracks', INK.tracks]);
    heading(box, title, legend);
    const most = Math.max(1, Math.max.apply(null, list.map(b => b.movies + b.episodes + b.tracks)));
    const n = Math.max(1, list.length);
    const gap = n > 20 ? 4 : 10;
    const w = Math.max(6, (width - gap * (n - 1)) / n);
    const every = Math.max(1, Math.ceil(n / (width / 110)));
    const bars = h('div', 'ins-bars', box);
    bars.style.height = (height + 60) + 'px';
    list.forEach((b, i) => {
      const col = h('div', 'ins-col', bars);
      col.style.width = w + 'px';
      col.style.marginRight = (i < n - 1 ? gap : 0) + 'px';
      const total = b.movies + b.episodes + b.tracks;
      if (total && total === most) h('div', 'ins-peak', col).textContent = total;
      let above = false;
      if (b.tracks) { const t = h('div', 'ins-bar', col); t.style.height = Math.max(2, height * b.tracks / most) + 'px'; t.style.background = INK.tracks; above = true; }
      if (b.episodes) { const e = h('div', 'ins-bar' + (above ? ' ins-under' : ''), col); e.style.height = Math.max(2, height * b.episodes / most) + 'px'; e.style.background = INK.episodes; above = true; }
      if (b.movies) { const m = h('div', 'ins-bar' + (above ? ' ins-under' : ''), col); m.style.height = Math.max(2, height * b.movies / most) + 'px'; m.style.background = INK.films; }
      h('div', 'ins-label', col).textContent = i % every === 0 ? b.label : '';
    });
  }

  function histogram(parent, title, values, labels, every, ink, width) {
    if (!values || !values.some(v => v > 0)) return;
    const box = h('div', 'ins-chart', parent);
    box.style.width = width + 'px';
    heading(box, title);
    const most = Math.max(1, Math.max.apply(null, values));
    const n = values.length;
    const gap = n > 10 ? 6 : 16;
    const w = Math.max(8, (width - gap * (n - 1)) / n);
    const bars = h('div', 'ins-bars', box);
    bars.style.height = '220px';
    values.forEach((v, i) => {
      const col = h('div', 'ins-col', bars);
      col.style.width = w + 'px';
      col.style.marginRight = (i < n - 1 ? gap : 0) + 'px';
      if (v && v === most) h('div', 'ins-peak', col).textContent = v;
      const b = h('div', 'ins-bar', col);
      b.style.height = Math.max(3, 150 * v / most) + 'px';
      b.style.background = ink;
      h('div', 'ins-label', col).textContent = i % every === 0 ? labels[i / every] : '';
    });
  }

  function barList(parent, title, list, ink) {
    if (!list || !list.length) return;
    const box = h('div', 'ins-chart ins-list', parent);
    heading(box, title);
    const most = Math.max(1, Math.max.apply(null, list.map(e => e[1]).concat([1])));
    list.forEach(([name, n]) => {
      const row = h('div', 'ins-list-row', box);
      h('span', 'ins-list-name', row).textContent = name;
      const track = h('span', 'ins-hbar-track', row);
      const b = h('i', 'ins-hbar', track);
      b.style.width = Math.max(2, 100 * n / most) + '%';
      b.style.background = ink;
      h('span', 'ins-list-n', row).textContent = n;
    });
  }

  function posters(parent, title, list, one, many) {
    const box = h('div', 'ins-chart', parent);
    heading(box, title);
    const row = h('div', 'ins-row ins-posters', box);
    const gap = 28;
    const pw = Math.min(180, Math.floor((PAGE_W - gap * 9) / 10));
    const ph = Math.round(pw * 1.5);
    list.forEach((e, i) => {
      const t = h('div', 'ins-poster', row);
      t.style.width = pw + 'px';
      if (i) t.style.marginLeft = gap + 'px';
      const pic = h('div', 'ins-poster-pic', t);
      pic.style.width = pw + 'px';
      pic.style.height = ph + 'px';
      const img = h('img', '', pic);
      img.alt = '';
      loadImage(img, session.server.image(e.item.thumb, pw, ph));
      h('div', 'ins-rank', pic).textContent = i + 1;
      h('div', 'ins-poster-title', t).textContent = e.item.title;
      h('div', 'ins-poster-n', t).textContent = plural(e.count, one, many);
    });
  }

  function users(parent, list, pageIdx, totalPages) {
    const box = h('div', 'ins-chart ins-lb', parent);
    const table = h('table', 'ins-lb-table', box);
    const thead = h('thead', '', table);
    const hrow = h('tr', '', thead);
    const favCols = [];
    if (hasMedia('movie')) favCols.push(['Favourite film', 'favFilm']);
    if (hasMedia('episode')) favCols.push(['Favourite show', 'favShow']);
    if (hasMedia('track')) {
      favCols.push(['Favourite album', 'favAlbum']);
      favCols.push(['Favourite song', 'favSong']);
    }
    ['Person', 'Plays', 'Hours', 'Streak', 'Longest gap', 'Busiest month', 'Biggest day']
      .forEach(label => { h('th', '', hrow).textContent = label; });
    favCols.forEach(([label]) => { h('th', 'ins-lb-grow', hrow).textContent = label; });
    h('th', '', hrow).textContent = 'First play';
    const tbody = h('tbody', '', table);
    list.forEach(p => {
      const tr = h('tr', '', tbody);
      const tdWho = h('td', 'ins-lb-who', tr);
      const wrap = h('div', 'ins-lb-person', tdWho);
      const face = h('div', 'ins-face', wrap);
      face.textContent = p.name.charAt(0).toUpperCase();
      if (p.thumb) { const img = h('img', '', face); img.alt = ''; loadImage(img, cachedAvatar(p.thumb)); }
      h('span', 'ins-user-name', wrap).textContent = p.name;
      h('td', 'ins-lb-hi', tr).textContent = String(p.plays);
      h('td', 'ins-lb-hi', tr).textContent = hoursText(p.hours) + 'h';
      h('td', 'ins-lb-hi', tr).textContent = p.streak > 1 ? p.streak + 'd' : '—';
      h('td', '', tr).textContent = p.gap;
      h('td', '', tr).textContent = p.busyMonth;
      h('td', '', tr).textContent = p.biggestDay;
      favCols.forEach(([, key]) => { h('td', 'ins-lb-grow ins-lb-hi', tr).textContent = p[key]; });
      h('td', '', tr).textContent = p.firstPlay;
    });
    if (totalPages > 1) {
      const foot = h('div', 'ins-lb-foot', box);
      const hint = pageIdx < totalPages - 1 ? ' · ▼ More' : ' · ▲ Previous';
      foot.textContent = 'Page ' + (pageIdx + 1) + ' of ' + totalPages + hint;
    }
  }

  function render(s) {
    const lbPages = Math.max(1, Math.ceil(s.users.length / LB_PAGE));
    setLeaderboardPages(lbPages);
    pages.forEach(p => { p.innerHTML = ''; });
    // Overview
    const totals = h('div', 'ins-row ins-totals', pages[0]);
    const musicOnly = hasMedia('track') && !hasMedia('movie') && !hasMedia('episode');
    big(totals, hoursText(s.hours), musicOnly ? 'hours played' : 'hours watched', icons.clockIcon, INK.hours, vsLast(s, s.hours, 'hours'));
    if (hasMedia('movie')) big(totals, s.movies, s.movies === 1 ? 'film' : 'films', icons.film, INK.films, vsLast(s, s.movies, 'movies'));
    if (hasMedia('episode')) big(totals, s.episodes, s.episodes === 1 ? 'episode' : 'episodes', icons.tv, INK.episodes, vsLast(s, s.episodes, 'episodes'));
    if (hasMedia('track') && (media !== 'all' || s.tracks)) big(totals, s.tracks, s.tracks === 1 ? 'track' : 'tracks', icons.music, INK.tracks, vsLast(s, s.tracks, 'tracks'));
    big(totals, s.days, s.days === 1 ? 'day with something on' : 'days with something on', icons.calendar, INK.time);
    if (s.streak > 1) big(totals, s.streak, 'day streak', icons.calendar, INK.decades);
    if (s.bestDay && s.bestDay.plays > 1) big(totals, s.bestDay.plays, 'plays on ' + s.bestDay.label, icons.star, INK.studios);
    if (s.rewatched) {
      const names = s.rewatchedTitles.slice(0, 2).join(', ') + (s.rewatchedTitles.length > 2 ? ' +' + (s.rewatchedTitles.length - 2) + ' more' : '');
      big(totals, s.rewatched, s.rewatched === 1 ? 'film seen again' : 'films seen again', icons.restart, INK.genres, null, names);
    }
    // Facts about the films, and how much of the Movies library is watched.
    const facts = h('div', 'ins-row ins-gap', pages[0]);
    if (hasMedia('movie') && s.oldest) wideCard(facts, 'Oldest film watched', s.oldest.item.title, releaseDate(s.oldest.item), s.oldest.item, who !== 'me' && s.oldest.watcher ? 'Watched by ' + s.oldest.watcher : '');
    if (hasMedia('movie') && s.newest) wideCard(facts, 'Newest film watched', s.newest.item.title, releaseDate(s.newest.item), s.newest.item, who !== 'me' && s.newest.watcher ? 'Watched by ' + s.newest.watcher : '');
    if (hasMedia('movie') && s.library && s.library.movies) libraryCard(facts, 'Movie library watched (all time)', s.library.movies, INK.films);
    if (hasMedia('episode') && s.library && s.library.episodes) libraryCard(facts, 'TV library watched (all time)', s.library.episodes, INK.episodes);
    if (!facts.childNodes.length) facts.style.display = 'none';
    const under = h('div', 'ins-row ins-gap', pages[0]);
    const unit = { day: 'by day', week: 'by week', month: 'by month', year: 'by year' }[s.timeline.unit];
    stacked(under, 'Plays ' + unit, s.timeline.buckets, PAGE_W, 230);
    // Top
    if (s.shows.length) posters(pages[1], 'Top shows', s.shows, 'episode', 'episodes');
    if (s.films.length) posters(pages[1], 'Top films', s.films, 'time', 'times');
    if (hasMedia('track') && media !== 'all' && s.artists.length) posters(pages[1], 'Top artists', s.artists, 'play', 'plays');
    if (hasMedia('track') && media !== 'all' && s.albums.length) posters(pages[1], 'Top albums', s.albums, 'play', 'plays');
    // People
    if (s.directors.length || s.actors.length || s.writers.length) {
      const ppl = h('div', 'ins-row', pages[2]);
      if (s.directors.length) barList(ppl, 'Top directors', s.directors, INK.films);
      if (s.actors.length) barList(ppl, 'Top actors', s.actors, INK.episodes);
      if (s.writers.length) barList(ppl, 'Top writers', s.writers, INK.time);
    }
    // When
    const when = h('div', 'ins-row ins-gap', pages[3]);
    const dayW = Math.round((PAGE_W - 70) * 0.60);
    histogram(when, 'When in the day (start time)', s.hoursOfDay, ['00', '06', '12', '18'], 6, INK.time, dayW);
    histogram(when, 'Which days', s.weekdays, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], 1, INK.time, PAGE_W - 70 - dayW);
    stacked(pages[3], period === 'all' ? 'By month' : 'The last twelve months', s.months, PAGE_W, 190);
    // What
    const what = h('div', 'ins-row', pages[4]);
    barList(what, 'Genres', s.genres, INK.genres);
    barList(what, 'Decades', s.decades, INK.decades);
    barList(what, 'Studios and networks', s.studios, INK.studios);
    if (s.contentRatings.length || s.userRatings.length) {
      const more = h('div', 'ins-row ins-gap', pages[4]);
      if (s.contentRatings.length) barList(more, 'Content ratings', s.contentRatings, INK.time);
      if (s.userRatings.length) barList(more, 'Your ratings', s.userRatings, INK.decades);
    }
    // Leaderboard (split across pages if there are more people than fit on one)
    for (let i = 0; i < lbPages; i++) {
      const chunk = s.users.slice(i * LB_PAGE, (i + 1) * LB_PAGE);
      if (chunk.length) users(pages[5 + i], chunk, i, lbPages);
    }
    // Drop any row that ended up with no widgets, then hide blank pages.
    pages.forEach(p => {
      Array.from(p.querySelectorAll('.ins-row')).forEach(r => { if (!r.children.length) r.parentNode.removeChild(r); });
      toggleClass(p, 'hidden', !p.children.length);
    });
    renderSection();
  }

  function destroyDiary() {
    if (diaryView) { diaryView.destroy(); diaryView = null; }
    diaryHost.innerHTML = '';
  }

  async function mountDiary() {
    if (!createDiary) return;
    if (who === 'me' && myAccount === undefined) myAccount = await account(session.server).catch(() => null);
    if (!alive || !diaryMode) return;
    destroyDiary();
    diaryView = createDiary({
      mine: who === 'me',
      accountID: who === 'me' ? myAccount || null : who === 'all' ? null : who.length === 1 ? who[0].id : null,
      accountIDs: Array.isArray(who) && who.length > 1 ? who.map(u => u.id) : null,
      media,
      from: since(period),
      period: PERIODS.find(x => x[0] === period)[1],
      onTop: () => { inDiary = false; renderHead(); },
    });
    diaryHost.appendChild(diaryView.el);
    if (!inDiary && diaryView.blur) diaryView.blur();
  }

  function applyFilters() {
    renderHead();
    if (diaryMode) { chartsDirty = true; mountDiary(); }
    else load();
  }

  function setDiaryMode(on) {
    diaryMode = on;
    inDiary = false;
    pagesEl.style.display = on ? 'none' : '';
    toggleClass(diaryHost, 'hidden', !on);
    renderHead();
    if (on) mountDiary();
    else {
      destroyDiary();
      if (chartsDirty) { chartsDirty = false; load(); }
    }
  }

  async function pickWho() {
    const server = session.server;
    const list = await getAccounts(server);
    if (!alive) return;
    if (myAccount === undefined) myAccount = await account(server);
    if (!alive) return;
    let dirty = false;
    let picked = Array.isArray(who) ? who.slice() : [];
    const set = next => { dirty = false; who = next; applyFilters(); };
    const meRow = { icon: icons.person, label: 'Just me', on: who === 'me', run: () => set('me') };
    const allRow = { icon: icons.people, label: 'Everyone', on: who === 'all', run: () => set('all') };
    const clearTop = () => {
      meRow.on = false; allRow.on = false;
      if (meRow.rowEl) toggleClass(meRow.rowEl, 'on', false);
      if (allRow.rowEl) toggleClass(allRow.rowEl, 'on', false);
    };
    const items = [meRow, allRow];
    const meAcc = list.find(a => String(a.id) === myAccount);
    const friends = list.filter(a => a.name && String(a.id) !== myAccount)
      .sort((a, b) => a.name.localeCompare(b.name));
    const peopleList = (meAcc ? [meAcc] : []).concat(friends);
    if (peopleList.length) {
      items.push(null);
      peopleList.forEach(a => {
        const id = String(a.id);
        const label = id === myAccount ? (a.name || 'Me') + ' (you)' : a.name;
        const row = {
          icon: icons.person,
          label,
          on: picked.some(u => u.id === id),
          stay: true,
          run() {
            clearTop();
            if (picked.some(u => u.id === id)) picked = picked.filter(u => u.id !== id);
            else picked.push({ id, name: a.name || 'Me' });
            row.on = picked.some(u => u.id === id);
            dirty = true;
          },
        };
        items.push(row);
      });
    }
    showMenu({
      title: 'Who',
      subtitle: peopleList.length > 1 ? 'Back to apply' : '',
      items,
      anchor: whoChip,
      oneLine: true,
      onClose() {
        if (!dirty) return;
        who = picked.length === 1 && picked[0].id === myAccount ? 'me' : picked.length ? picked : 'me';
        applyFilters();
      },
    });
  }

  function pickMedia() {
    let dirty = false;
    let picked = Array.isArray(media) ? media.slice() : [];
    const setAll = () => { dirty = false; media = 'all'; applyFilters(); };
    const allRow = { icon: icons.filter, label: 'All media', on: media === 'all', run: setAll };
    const items = [allRow, null];
    MEDIA.slice(1).forEach(([id, label]) => {
      const row = {
        icon: mediaIcon(id),
        label,
        on: picked.includes(id),
        stay: true,
        run() {
          allRow.on = false;
          if (allRow.rowEl) toggleClass(allRow.rowEl, 'on', false);
          if (picked.includes(id)) picked = picked.filter(x => x !== id);
          else picked.push(id);
          row.on = picked.includes(id);
          dirty = true;
        },
      };
      items.push(row);
    });
    showMenu({
      title: 'Media',
      subtitle: 'Back to apply',
      items,
      anchor: mediaChip,
      oneLine: true,
      onClose() {
        if (!dirty) return;
        media = !picked.length || picked.length === MEDIA.length - 1 ? 'all' : picked;
        applyFilters();
      },
    });
  }

  renderSection();
  bar.load();
  load();

  return {
    el,
    name: 'insights',
    onShow() { ambience.restore(); bar.show(); if (diaryView) diaryView.onShow(); },
    onKey(action) {
      if (inBar) {
        if (bar.onKey(action)) return true;
        if (bar.isSide && (action === 'right' || action === 'back')) { inBar = false; bar.focus(false); renderHead(); return true; }
        if (bar.isSide && action === 'up') { inBar = false; bar.focus(false); inDiary = false; if (diaryView && diaryView.blur) diaryView.blur(); renderHead(); return true; }
        if (bar.isSide && action === 'down') {
          inBar = false; bar.focus(false);
          if (diaryMode && diaryView) { inDiary = true; renderHead(); diaryView.focusFromTop(); }
          else renderHead();
          return true;
        }
        if (!bar.isSide && action === 'down') { inBar = false; bar.focus(false); renderHead(); return true; }
        return action !== 'back'; // Back leaves the page (Home is under it)
      }
      if (diaryMode && inDiary && diaryView) {
        if (action === 'back') {
          if (diaryView.onKey(action)) return true;
          inDiary = false;
          if (diaryView.blur) diaryView.blur();
          renderHead();
          return true;
        }
        return diaryView.onKey(action);
      }
      switch (action) {
        case 'left':
          if (pick === 0 && bar.isSide) { inBar = true; bar.focus(true); renderHead(); return true; }
          pick = Math.max(0, pick - 1); renderHead(); return true;
        case 'right': pick = Math.min(createDiary ? 8 : 6, pick + 1); renderHead(); return true;
        case 'down':
          if (diaryMode) {
            if (diaryView) { inDiary = true; renderHead(); diaryView.focusFromTop(); }
            return true;
          }
          section = Math.min(Math.max(0, activePages().length - 1), section + 1); renderSection(); return true;
        case 'up':
          if (!diaryMode && section > 0) { section--; renderSection(); return true; }
          if (!bar.isSide) { inBar = true; bar.focus(true); renderHead(); }
          return true;
        case 'back':
          if (diaryMode) { setDiaryMode(false); return true; }
          return false;
        case 'enter':
          if (pick === 7) {
            if (diaryMode) setDiaryMode(false);
            return true;
          }
          if (pick === 8) {
            if (createDiary && !diaryMode) setDiaryMode(true);
            return true;
          }
          if (pick === 5) { pickWho(); return true; }
          if (pick === 6) { pickMedia(); return true; }
          if (PERIODS[pick][0] !== period) { period = PERIODS[pick][0]; applyFilters(); }
          return true;
      }
      return false;
    },
    destroy() { alive = false; destroyDiary(); bar.destroy(); },
  };
}

// Insights (ideas from StreamPilot and Tautulli):
// what's been watched, from the server's own watch history, in four sections
// stepped through with ▲▼. Overview: the totals, plays over the period
// (films and episodes), and who watched most (Everyone). Top: the shows and
// films. When: hour of day, weekday and the last twelve months. What:
// genres, decades, studios. ◀▶ pick the period or Just me / Everyone at the
// top, OK applies it; Diary at the end opens the films watched, day by day
// (screens/diary.js). The history is the server owner's to read.
import { h, setTransform, toggleClass } from '../util/dom.js';
import { TopNav } from '../ui/topnav.js';
import { showMenu } from '../ui/menu.js';
import * as icons from '../ui/icons.js';
import { session } from '../session.js';
import { cachedHomeUsers } from '../homeUsers.js';
import { load as loadImage } from '../ui/images.js';
import { error } from '../util/log.js';
import { H } from '../util/screen.js';

const PERIODS = [['week', '7 days'], ['month', '30 days'], ['quarter', '90 days'], ['year', 'This year'], ['all', 'All time']];
const MEDIA = [['all', 'All media'], ['movie', 'Movies'], ['episode', 'TV shows'], ['track', 'Music']];
const SECTIONS = ['Overview', 'Top', 'When', 'What'];
// The charts' colours, whatever the theme: films, episodes and tracks always
// the same three (told apart by colour-blind eyes on dark backgrounds), each
// single-series chart one hue.
const INK = { films: '#338CED', episodes: '#E76624', tracks: '#9887EF', time: '#00A888', genres: '#9887EF', decades: '#D28E05', studios: '#E24D8B', hours: '#0AAC23' };
const PAGE_TOP = 350;
const PAGE = 1000;       // history entries per request
const MOST = 20000;      // and no more than this many (as Diary)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const keyOf = v => { const k = String(v == null ? '' : v).split('/').pop(); return /^\d+$/.test(k) ? k : null; };
const hoursText = x => (x >= 10 ? Math.round(x) : x.toFixed(1));
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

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

// The last twelve months, this one last.
function lastMonths(plays) {
  const now = new Date();
  const starts = [];
  for (let i = 11; i >= 0; i--) starts.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  const out = starts.map(d => ({ label: MONTHS[d.getMonth()], movies: 0, episodes: 0, tracks: 0 }));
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

export function InsightsScreen({ openDiary } = {}) {
  const el = h('div', 'screen insights');
  const pagesEl = h('div', 'ins-pages', el);
  const head = h('div', 'ins-head under-bar', el);
  const choicesEl = h('div', 'ins-choices', head);
  const tabsEl = h('div', 'ins-tabs', head);
  const bar = TopNav(el, { current: 'insights' });

  let period = 'month';
  let who = 'me';     // 'me', 'all', or { id, name }
  let media = 'all';  // 'all', 'movie', 'episode', 'track'
  let pick = 1;       // 0…4 the periods, 5 who, 6 media, 7 Diary
  let section = 0;
  let inBar = false;  // focus is on the top bar (Up from the top of the page)
  let alive = true;
  let loadGen = 0;
  const details = {}; // ratingKey → the title's details (genres, year, studio, length)
  let myAccount;      // this user's account id on the server; null: not found
  let accounts = null;
  let whoChip = null;
  let mediaChip = null;

  const pages = SECTIONS.map(() => h('div', 'ins-page', pagesEl));

  const mediaIcon = m => (m === 'movie' ? icons.film : m === 'episode' ? icons.tv : m === 'track' ? icons.music : icons.filter);

  function renderHead() {
    choicesEl.innerHTML = '';
    PERIODS.forEach(([id, label], i) => {
      const c = h('div', 'ins-chip', choicesEl);
      c.textContent = label;
      toggleClass(c, 'on', period === id);
      toggleClass(c, 'focus', !inBar && pick === i);
    });
    whoChip = h('div', 'ins-chip on ins-who', choicesEl);
    whoChip.innerHTML = who === 'all' ? icons.people : icons.person;
    h('span', '', whoChip).textContent = who === 'me' ? 'Just me' : who === 'all' ? 'Everyone' : who.name;
    toggleClass(whoChip, 'focus', !inBar && pick === 5);
    mediaChip = h('div', 'ins-chip on ins-who', choicesEl);
    mediaChip.innerHTML = mediaIcon(media);
    h('span', '', mediaChip).textContent = MEDIA.find(x => x[0] === media)[1];
    toggleClass(mediaChip, 'focus', !inBar && pick === 6);
    if (openDiary) {
      const diary = h('div', 'ins-chip ins-who', choicesEl);
      diary.innerHTML = icons.book;
      h('span', '', diary).textContent = 'Diary';
      toggleClass(diary, 'focus', !inBar && pick === 7);
    }
    tabsEl.innerHTML = '';
    SECTIONS.forEach((name, i) => {
      const t = h('div', 'ins-tab', tabsEl);
      t.textContent = name;
      toggleClass(t, 'on', i === section);
    });
    h('div', 'ins-tab-hint', tabsEl).textContent = '▲▼';
  }

  function renderSection() {
    renderHead();
    pages.forEach((p, i) => toggleClass(p, 'on', i === section));
    setTransform(pagesEl, 'translateY(' + (PAGE_TOP - section * (H - PAGE_TOP)) + 'px)');
  }

  function note(text) {
    pages.forEach(p => { p.innerHTML = ''; h('div', 'ins-note', p).textContent = text; });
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
    if (!pagesEl.querySelector('.ins-row')) note('Reading the watch history…');
    toggleClass(el, 'loading', true);
    try {
      if (who === 'me' && myAccount === undefined) myAccount = await account(server);
      const accountID = who === 'me' ? myAccount : who === 'all' ? null : who.id;
      const keep = p => (media === 'all' ? (p.type === 'movie' || p.type === 'episode' || p.type === 'track') : p.type === media);
      // The history a page at a time, newest first, until past the period's start
      // (all time: to the first entry the server has, or MOST).
      const from = since(period);
      const all = [];
      for (let start = 0; start < MOST; start += PAGE) {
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
        if (got.length < PAGE || got[got.length - 1].viewedAt < from) break;
      }
      const plays = all.filter(p => p.viewedAt >= from);
      if (!plays.length) { note('Nothing watched in this time.'); return; }
      // What each play was: the film, the episode and its show, or the track and its artist/album.
      const want = {};
      plays.forEach(p => {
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
      const showCount = {};
      const filmCount = {};
      const artistCount = {};
      const albumCount = {};
      const genres = {};
      const decades = {};
      const studios = {};
      plays.forEach(p => {
        const at = new Date(p.viewedAt * 1000);
        days[Math.floor(p.viewedAt / 86400)] = true;
        s.hoursOfDay[at.getHours()]++;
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
        if (about.year) { const dec = Math.floor(about.year / 10) * 10 + 's'; decades[dec] = (decades[dec] || 0) + 1; }
        if (about.studio) studios[about.studio] = (studios[about.studio] || 0) + 1;
      });
      s.days = Object.keys(days).length;
      s.rewatched = Object.keys(filmCount).filter(k => filmCount[k] > 1).length;
      s.timeline = timeline(plays, period);
      s.months = lastMonths(all);
      s.genres = top(genres, 8);
      s.decades = top(decades, 6);
      s.studios = top(studios, 6);
      s.shows = top(showCount, 10).map(([k, n]) => details[k] && { item: details[k], count: n }).filter(Boolean);
      s.films = top(filmCount, 10).map(([k, n]) => details[k] && { item: details[k], count: n }).filter(Boolean);
      s.artists = top(artistCount, 10).map(([k, n]) => details[k] && { item: details[k], count: n }).filter(Boolean);
      s.albums = top(albumCount, 10).map(([k, n]) => details[k] && { item: details[k], count: n }).filter(Boolean);
      s.users = who === 'all' ? await people(plays, server) : [];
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
    const count = {};
    const secs = {};
    plays.forEach(p => {
      const id = String(p.accountID);
      count[id] = (count[id] || 0) + 1;
      secs[id] = (secs[id] || 0) + ((details[keyOf(p.ratingKey || p.key)] || {}).duration || 0) / 1000;
    });
    return top(count, 6).map(([id, n]) => {
      const a = list.find(x => String(x.id) === id) || {};
      const name = a.name || 'Someone';
      // The server's accounts have no pictures: a Plex Home user's, else an initial.
      const home = homes.find(u => (u.title || '').toLowerCase() === name.toLowerCase());
      return { name, thumb: a.thumb || (home && home.thumb), plays: n, hours: (secs[id] || 0) / 3600 };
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

  // A total, with its icon in its chart's colour.
  function big(parent, value, label, icon, ink) {
    const b = h('div', 'ins-big', parent);
    const v = h('div', 'ins-big-value', b);
    v.textContent = value;
    const i = h('i', 'ins-icon', v);
    i.innerHTML = icon;
    i.style.color = ink;
    h('div', 'ins-big-label', b).textContent = label;
  }

  // Bars of tracks, episodes and films, a few labels under them.
  function stacked(parent, title, list, width, height) {
    const box = h('div', 'ins-chart', parent);
    box.style.width = width + 'px';
    const hasTracks = list.some(b => b.tracks);
    const legend = [];
    if (media === 'all' || media === 'movie') legend.push(['Films', INK.films]);
    if (media === 'all' || media === 'episode') legend.push(['Episodes', INK.episodes]);
    if (media === 'track' || (media === 'all' && hasTracks)) legend.push(['Tracks', INK.tracks]);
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

  function histogram(parent, title, values, labels, every, ink) {
    const box = h('div', 'ins-chart', parent);
    heading(box, title);
    const most = Math.max(1, Math.max.apply(null, values));
    const w = values.length > 10 ? 30 : 74;
    const bars = h('div', 'ins-bars', box);
    bars.style.height = '220px';
    values.forEach((v, i) => {
      const col = h('div', 'ins-col', bars);
      col.style.width = w + 'px';
      col.style.marginRight = (values.length > 10 ? 6 : 14) + 'px';
      if (v && v === most) h('div', 'ins-peak', col).textContent = v;
      const b = h('div', 'ins-bar', col);
      b.style.height = Math.max(3, 150 * v / most) + 'px';
      b.style.background = ink;
      h('div', 'ins-label', col).textContent = i % every === 0 ? labels[i / every] : '';
    });
  }

  function barList(parent, title, list, ink) {
    const box = h('div', 'ins-chart ins-list', parent);
    heading(box, title);
    const most = Math.max(1, Math.max.apply(null, list.map(e => e[1]).concat([1])));
    list.forEach(([name, n]) => {
      const row = h('div', 'ins-list-row', box);
      h('span', 'ins-list-name', row).textContent = name;
      const b = h('i', 'ins-hbar', row);
      b.style.width = Math.max(6, 230 * n / most) + 'px';
      b.style.background = ink;
      h('span', 'ins-list-n', row).textContent = n;
    });
  }

  function posters(parent, title, list, one, many) {
    const box = h('div', 'ins-chart', parent);
    heading(box, title);
    const row = h('div', 'ins-row', box);
    list.forEach((e, i) => {
      const t = h('div', 'ins-poster', row);
      const pic = h('div', 'ins-poster-pic', t);
      const img = h('img', '', pic);
      img.alt = '';
      loadImage(img, session.server.image(e.item.thumb, 150, 225));
      h('div', 'ins-rank', pic).textContent = i + 1;
      h('div', 'ins-poster-title', t).textContent = e.item.title;
      h('div', 'ins-poster-n', t).textContent = plural(e.count, one, many);
    });
  }

  function users(parent, list) {
    const box = h('div', 'ins-chart ins-users', parent);
    heading(box, 'Who watched most');
    list.forEach(p => {
      const row = h('div', 'ins-user', box);
      const face = h('div', 'ins-face', row);
      face.textContent = p.name.charAt(0).toUpperCase();
      if (p.thumb) { const img = h('img', '', face); img.alt = ''; loadImage(img, p.thumb); }
      h('span', 'ins-user-name', row).textContent = p.name;
      h('span', 'ins-user-n', row).textContent = plural(p.plays, 'play', 'plays');
      h('span', 'ins-user-n', row).textContent = hoursText(p.hours) + ' h';
    });
  }

  function render(s) {
    pages.forEach(p => { p.innerHTML = ''; });
    // Overview
    const totals = h('div', 'ins-row', pages[0]);
    big(totals, hoursText(s.hours), media === 'track' ? 'hours played' : 'hours watched', icons.clockIcon, INK.hours);
    if (media === 'all' || media === 'movie') big(totals, s.movies, s.movies === 1 ? 'film' : 'films', icons.film, INK.films);
    if (media === 'all' || media === 'episode') big(totals, s.episodes, s.episodes === 1 ? 'episode' : 'episodes', icons.tv, INK.episodes);
    if (media === 'track' || (media === 'all' && s.tracks)) big(totals, s.tracks, s.tracks === 1 ? 'track' : 'tracks', icons.music, INK.tracks);
    big(totals, s.days, s.days === 1 ? 'day with something on' : 'days with something on', icons.calendar, INK.time);
    if (s.rewatched) big(totals, s.rewatched, s.rewatched === 1 ? 'film seen again' : 'films seen again', icons.restart, INK.genres);
    const under = h('div', 'ins-row ins-gap', pages[0]);
    const unit = { day: 'by day', week: 'by week', month: 'by month', year: 'by year' }[s.timeline.unit];
    stacked(under, 'Plays ' + unit, s.timeline.buckets, s.users.length ? 1060 : 1700, 230);
    if (s.users.length) users(under, s.users);
    // Top
    if (s.shows.length) posters(pages[1], 'Top shows', s.shows, 'episode', 'episodes');
    if (s.films.length) posters(pages[1], 'Top films', s.films, 'time', 'times');
    if (media === 'track' && s.artists.length) posters(pages[1], 'Top artists', s.artists, 'play', 'plays');
    if (media === 'track' && s.albums.length) posters(pages[1], 'Top albums', s.albums, 'play', 'plays');
    // When
    const when = h('div', 'ins-row', pages[2]);
    histogram(when, 'When in the day', s.hoursOfDay, ['00', '06', '12', '18'], 6, INK.time);
    histogram(when, 'Which days', s.weekdays, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], 1, INK.time);
    stacked(pages[2], 'The last twelve months', s.months, 1700, 190);
    // What
    const what = h('div', 'ins-row', pages[3]);
    barList(what, 'Genres', s.genres, INK.genres);
    barList(what, 'Decades', s.decades, INK.decades);
    barList(what, 'Studios and networks', s.studios, INK.studios);
  }

  async function pickWho() {
    const server = session.server;
    const list = await getAccounts(server);
    if (!alive) return;
    if (myAccount === undefined) myAccount = await account(server);
    if (!alive) return;
    const set = next => { who = next; renderHead(); load(); };
    const items = [
      { icon: icons.person, label: 'Just me', on: who === 'me', run: () => set('me') },
      { icon: icons.people, label: 'Everyone', on: who === 'all', run: () => set('all') },
    ];
    const friends = list.filter(a => a.name && String(a.id) !== myAccount)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (friends.length) {
      items.push(null);
      friends.forEach(a => {
        const id = String(a.id);
        items.push({ icon: icons.person, label: a.name, on: typeof who === 'object' && who.id === id, run: () => set({ id, name: a.name }) });
      });
    }
    showMenu({ title: 'Who', items, anchor: whoChip, oneLine: true });
  }

  function pickMedia() {
    const set = next => { media = next; renderHead(); load(); };
    showMenu({
      title: 'Media',
      items: MEDIA.map(([id, label]) => ({ icon: mediaIcon(id), label, on: media === id, run: () => set(id) })),
      anchor: mediaChip,
      oneLine: true,
    });
  }

  renderSection();
  bar.load();
  load();

  return {
    el,
    name: 'insights',
    onShow() { bar.show(); },
    onKey(action) {
      if (inBar) {
        if (bar.onKey(action)) return true;
        if (action === 'down') { inBar = false; bar.focus(false); renderHead(); return true; }
        return action !== 'back'; // Back leaves the page (Home is under it)
      }
      switch (action) {
        case 'left': pick = Math.max(0, pick - 1); renderHead(); return true;
        case 'right': pick = Math.min(openDiary ? 7 : 6, pick + 1); renderHead(); return true;
        case 'down': section = Math.min(SECTIONS.length - 1, section + 1); renderSection(); return true;
        case 'up':
          if (section > 0) { section--; renderSection(); return true; }
          inBar = true; bar.focus(true); renderHead(); return true;
        case 'enter':
          // Diary: the films you watched, by day (Just me: your account's; friend: theirs).
          if (pick === 7) {
            if (!openDiary) return true;
            const open = () => openDiary({
              mine: who === 'me',
              accountID: who === 'me' ? myAccount || null : who === 'all' ? null : who.id,
              from: since(period),
              period: PERIODS.find(x => x[0] === period)[1],
            });
            // Just me before your account is known: find it first, or the Diary would show everyone's.
            if (who === 'me' && myAccount === undefined) account(session.server).catch(() => null).then(a => { myAccount = a; if (alive) open(); });
            else open();
            return true;
          }
          if (pick === 5) { pickWho(); return true; }
          if (pick === 6) { pickMedia(); return true; }
          period = PERIODS[pick][0];
          renderHead();
          load();
          return true;
      }
      return false;
    },
    destroy() { alive = false; bar.destroy(); },
  };
}

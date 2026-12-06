// Season recaps from YouTube: "<show> season N recap" through the YouTube
// Data API (a free key from Google Cloud, typed into Settings → Story; a
// search, 10 or 25 results, costs 100 of the key's 10,000 daily units). The best few matches
// are kept on this TV for a week, so each season is searched once.
import * as store from '../util/store.js';
import { pref } from '../util/prefs.js';
import { warn } from '../util/log.js';

const API = 'https://www.googleapis.com/youtube/v3/';
const KEEP_MS = 7 * 86400000;
const KEEP_EMPTY_MS = 86400000;

export const hasKey = () => !!(pref('youtubeKey') || '').trim();

async function api(path, params) {
  const q = Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  const res = await fetch(API + path + '?' + q + '&key=' + encodeURIComponent(pref('youtubeKey').trim()));
  if (!res.ok) {
    let why = 'HTTP ' + res.status;
    try { const j = await res.json(); why = (j.error && j.error.message) || why; } catch (e) { /* not JSON */ }
    const err = new Error(why);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// ISO 8601 duration (PT6M12S) to seconds.
function seconds(iso) {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}

// The API's titles come HTML-escaped.
const unescape = s => (s || '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const norm = s => unescape(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

// Streaming services' and networks' own channels (exact names, compared
// normalized). A show's own channel ("Outlander", "Stranger Things") counts too.
const OFFICIAL = [
  'netflix', 'apple tv', 'apple tv+', 'hbo', 'hbo max', 'max', 'prime video', 'amazon prime video', 'amazon mgm studios',
  'disney+', 'disney plus', 'hulu', 'fx networks', 'fx', 'amc', 'amc+', 'peacock', 'paramount+', 'paramount plus',
  'showtime', 'starz', 'bbc', 'bbc iplayer', 'bbc one', 'itv', 'channel 4', 'sky tv', 'sky', 'nbc', 'abc', 'cbs',
  'fox', 'the cw', 'adult swim', 'crunchyroll', 'mgm+', 'britbox', 'acorn tv', 'svt', 'nrk', 'dr', 'viaplay', 'tv4',
];
const bare = s => norm(s).replace(/[^\p{L}\p{N}+ ]/gu, ' ').replace(/\s+/g, ' ').trim();
export const isOfficial = (channel, show) => OFFICIAL.includes(bare(channel)) || bare(channel) === bare(show) || bare(channel) === bare(show) + ' official';

// How well a video looks like this season's recap (3 or more is shown).
function score(v, show, n) {
  const t = norm(v.title);
  const name = norm(show).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w.length > 1);
  if (!name.length || !name.every(w => t.includes(w))) return -1; // another show
  let s = 4;
  if (/\b(recap|previously|story so far|explained|catch up)\b/.test(t)) s += 4; else s -= 2;
  const seasonHere = new RegExp('\\b(season|series|s)\\s?0?' + n + '\\b').test(t);
  const otherSeason = (t.match(/\b(?:season|series|s)\s?0?(\d+)\b/g) || []).some(x => +x.replace(/\D/g, '') !== n);
  if (seasonHere) s += 3;
  if (otherSeason && !seasonHere) s -= 4;
  if (/\b(trailer|teaser|reaction|reacts|review|ranking|ranked|clip|scene|behind the scenes|interview)\b/.test(t)) s -= 3;
  if (v.seconds && v.seconds < 50) s -= 4;          // Shorts
  if (v.seconds > 40 * 60) s -= 3;                  // whole episodes, podcasts, streams
  if (v.seconds >= 90 && v.seconds <= 20 * 60) s += 1;
  if (v.official) s += 5;                           // the service's own recap first
  return s;
}

// Up to 3 recap videos for season n of the show: [{ id, title, channel,
// seconds, thumb, official }], best first. Throws on a bad key or a used-up quota.
export async function findRecaps(show, n) {
  const cacheKey = 'ytrecap2:' + norm(show) + ':' + n;
  const hit = store.get(cacheKey);
  if (hit && Date.now() - hit.at < (hit.list.length ? KEEP_MS : KEEP_EMPTY_MS)) return hit.list;
  const found = await api('search', { part: 'snippet', type: 'video', maxResults: 25, q: show + ' season ' + n + ' recap' });
  const items = (found.items || []).filter(i => i.id && i.id.videoId);
  const details = items.length
    ? await api('videos', { part: 'contentDetails', id: items.map(i => i.id.videoId).join(',') }).catch(e => { warn('YouTube durations failed', e.message); return {}; })
    : {};
  const len = {};
  (details.items || []).forEach(d => { len[d.id] = seconds(d.contentDetails && d.contentDetails.duration); });
  const list = items.map((i, rank) => {
    const sn = i.snippet || {};
    const v = {
      id: i.id.videoId, title: unescape(sn.title), channel: unescape(sn.channelTitle), seconds: len[i.id.videoId] || 0,
      thumb: sn.thumbnails && (sn.thumbnails.high || sn.thumbnails.medium || sn.thumbnails.default || {}).url,
    };
    v.official = isOfficial(v.channel, show);
    v.score = score(v, show, n) - rank * 0.3; // YouTube's own order breaks ties
    return v;
  }).filter(v => v.score >= 3).sort((a, b) => b.score - a.score).slice(0, 3);
  store.set(cacheKey, { at: Date.now(), list });
  return list;
}

// Lyrics from lrclib.net, a free crowd-sourced list, for songs Plex has none
// for. Opt-in (Settings → Playback → Find missing lyrics): it sends the
// song's title, artist, album and length to that site.
import { VERSION } from '../config.js';
import { warn } from '../util/log.js';

const API = 'https://lrclib.net/api/';
const SAME_TIMING = 3; // seconds apart at most for another copy's timing to fit

// null: nothing under that address.
async function ask(path, params) {
  const q = Object.keys(params).filter(k => params[k]).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  const res = await fetch(API + path + '?' + q, { headers: { 'Lrclib-Client': 'J-FLIX v' + VERSION } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// "How Many Times (Remastered 2014)" and "how many times" are the same song.
const plainName = s => String(s || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim();
const norm = s => (plainName(s) || String(s || '')).toLowerCase().replace(/[’'`]/g, '').replace(/&/g, 'and').replace(/[\s.,!?:;"“”/-]+/g, ' ').trim();
const untimed = s => String(s || '').replace(/^(\[[^\]]*\]\s*)+/gm, '').trim();

// The lyrics as text, timed (LRC) when they have it, or '' when there are none.
// null: no answer, so it's worth asking again.
export async function lrclibLyrics(track) {
  const artist = track.originalTitle || track.grandparentTitle;
  if (!track.title || !artist) return '';
  const seconds = Math.round((track.duration || 0) / 1000);
  try {
    const exact = await ask('get', { track_name: track.title, artist_name: artist, album_name: track.parentTitle, duration: seconds });
    const text = exact && (exact.syncedLyrics || exact.plainLyrics);
    if (text) return text;
    // That needs the same album name, and a length within two seconds. Your
    // copy may differ a little: the same song by the same artist, the nearest
    // in length. Its words fit whatever the length, its timing only when close.
    const list = await ask('search', { track_name: plainName(track.title) || track.title, artist_name: artist });
    const apart = r => (seconds && r.duration ? Math.abs(r.duration - seconds) : SAME_TIMING + 1);
    const hit = (list || []).filter(r => (r.syncedLyrics || r.plainLyrics) && norm(r.trackName) === norm(track.title) && norm(r.artistName) === norm(artist))
      .sort((a, b) => apart(a) - apart(b))[0];
    if (!hit) return '';
    return (apart(hit) <= SAME_TIMING && hit.syncedLyrics) || hit.plainLyrics || untimed(hit.syncedLyrics);
  } catch (e) {
    warn('lrclib lookup failed', e.message);
    return null;
  }
}

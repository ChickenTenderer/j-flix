// Your Plex account's audio and subtitle settings (Settings → Account →
// Audio and subtitles): kept on plex.tv, each Home user their own, and the
// server picks a title's tracks by them in every Plex app. J-FLIX only adds
// what you pick while watching carrying on to the next episodes
// (player/tracks.js).
import { request } from './client.js';
import { session } from '../session.js';
import { pref, setPref } from '../util/prefs.js';
import { LANGUAGES } from '../player/tracks.js';

const USER = 'https://clients.plex.tv/api/v2/user';

// Plex's values for the settings that aren't languages.
export const SUBTITLE_MODES = { 0: 'Off', 1: 'When the audio is in another language', 2: 'Always' };
export const SDH_MODES = { 0: 'Prefer without', 1: 'Prefer SDH', 2: 'Only SDH', 3: 'Never SDH' };
export const FORCED_MODES = { 0: 'Prefer full subtitles', 1: 'Prefer forced', 2: 'Only forced', 3: 'Never forced' };

// The languages to pick from (two-letter, as plex.tv keeps them), A to Z by name.
const CODES = ['ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'gl', 'he', 'hi', 'hr', 'hu', 'id',
  'is', 'it', 'ja', 'ko', 'lt', 'lv', 'ms', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'ta', 'te', 'th', 'tl', 'tr', 'uk', 'vi', 'zh'];
let names = null;
export function tagName(tag) {
  if (!tag) return 'None';
  try {
    if (!names) names = new Intl.DisplayNames(['en'], { type: 'language' });
    const n = names.of(tag);
    if (n && n !== tag) return n;
  } catch (e) { /* older engines: our own list */ }
  const l = LANGUAGES.find(x => x[2] === String(tag).split('-')[0]);
  return l ? l[1] : tag;
}
export function languageList(current) {
  const codes = CODES.slice();
  if (current && codes.indexOf(current) === -1) codes.push(current);
  return codes.map(c => ({ tag: c, name: tagName(c) })).sort((a, b) => a.name.localeCompare(b.name));
}

let cache = null; // { token, profile }

// { defaultAudioLanguage, defaultSubtitleLanguage, autoSelectSubtitle,
//   defaultSubtitleAccessibility, defaultSubtitleForced, … }
export async function trackSettings(fresh = false) {
  if (!session.token) throw new Error('not signed in');
  if (!fresh && cache && cache.token === session.token) return cache.profile;
  const token = session.token;
  const user = await request(USER, { token });
  cache = { token, profile: user.profile || {} };
  followLanguage(cache.profile);
  return cache.profile;
}

// The account's settings when already read (else null).
export const cachedTrackSettings = () => (cache && cache.token === session.token ? cache.profile : null);

export async function setTrackSetting(field, value) {
  await request(USER + '/profile', { method: 'PUT', token: session.token, params: { [field]: value } });
  if (cache && cache.token === session.token) {
    cache.profile[field] = value;
    followLanguage(cache.profile);
  }
}

// J-FLIX's own uses of "your language" (subtitles while rewinding, recap
// captions) follow the account's subtitle language, else its audio language.
function followLanguage(p) {
  const tag = String(p.defaultSubtitleLanguage || p.defaultAudioLanguage || '').split('-')[0];
  if (!tag) return;
  const l = LANGUAGES.find(x => x[2] === tag);
  const code = l ? l[0] : tag;
  if (pref('preferredLanguage') !== code) setPref('preferredLanguage', code);
}

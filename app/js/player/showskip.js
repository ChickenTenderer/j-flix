// Skipping set for one show (a show's menu → Skipping…): its intro, credits
// and recaps each Skip button, Skip automatically or Off, over Settings →
// Playback's choice for everything else. Kept on this TV by the show's guid
// (the same on every server), else its server and ratingKey.
import * as store from '../util/store.js';
import { pref } from '../util/prefs.js';

export const SKIP_TYPES = [['intro', 'Intro', 'introSkip'], ['credits', 'Credits', 'credits'], ['recap', 'Recaps', 'recapSkip']];
export const SKIP_LABELS = { button: 'Show a button', auto: 'Skip automatically', off: 'Off' };
const ORDER = ['', 'button', 'auto', 'off']; // '' : as in Settings

// The show a movie, show, season or episode belongs to, as a key (movies: none).
export function showKey(item) {
  if (!item) return '';
  const guid = item.type === 'show' ? item.guid : item.type === 'season' ? item.parentGuid : item.type === 'episode' ? item.grandparentGuid : '';
  if (guid) return guid;
  const rk = item.type === 'show' ? item.ratingKey : item.type === 'season' ? item.parentRatingKey : item.type === 'episode' ? item.grandparentRatingKey : '';
  return rk ? (item.$srv || '') + '/' + rk : '';
}

const read = key => (key && store.get('showSkip:' + key, null)) || {};

// The choice for this kind of marker in item's show: its own, else Settings'.
export function skipMode(item, type) {
  const own = read(showKey(item))[type];
  if (own) return own;
  const t = SKIP_TYPES.find(x => x[0] === type);
  return t ? pref(t[2]) : 'off';
}

// The show's own choice ('' : as in Settings).
export const ownSkip = (item, type) => read(showKey(item))[type] || '';

// Steps the show's choice for type round (dir ±1); back to '' drops it.
export function stepSkip(item, type, dir) {
  const key = showKey(item);
  if (!key) return;
  const all = read(key);
  const next = ORDER[(ORDER.indexOf(all[type] || '') + dir + ORDER.length) % ORDER.length];
  if (next) all[type] = next; else delete all[type];
  store.set('showSkip:' + key, Object.keys(all).length ? all : undefined);
}

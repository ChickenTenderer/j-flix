// Local rewatch tracker for fully-watched TV shows: remembers the next episode
// to play without clearing Plex's watched history or play counts.
import { session, serverOf } from '../session.js';
import * as store from './store.js';

function storeKey(show) {
  const srv = serverOf(show);
  const user = (session.user && session.user.uuid) || '';
  return 'rewatch:' + user + ':' + (srv ? srv.id : '');
}

function showId(show) {
  return show && String(show.type === 'episode' ? show.grandparentRatingKey : show.ratingKey || '');
}

export function getRewatch(show) {
  const id = showId(show);
  if (!id) return null;
  const map = store.get(storeKey(show), null);
  return (map && map[id]) || null;
}

export function setRewatch(show, nextEpKey) {
  const id = showId(show);
  if (!id) return;
  const key = storeKey(show);
  const map = Object.assign({}, store.get(key, {}));
  if (nextEpKey) map[id] = String(nextEpKey);
  else delete map[id];
  store.set(key, Object.keys(map).length ? map : undefined);
}

export function clearRewatch(show) {
  setRewatch(show, null);
}

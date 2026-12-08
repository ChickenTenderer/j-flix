// Watched on the day you pick, then rated if you like; or taken back.
// A film not on your server (its Details page, the Diary): marked in plex.tv
// (discover.js markWatched). One on your server: marked there, and plex.tv
// hears of it a few seconds later. Either way the entry in your plex.tv watch
// history comes dated now and is then moved to the day (community.js).
// Unwatched: unmarked in both, and its entries out of your watch history.
import { showDatePick, earliestFor } from './datepick.js';
import { showRating } from './rating.js';
import { showMenu } from './menu.js';
import { markWatched, markUnwatched, rateDiscover, discoverId } from '../plex/discover.js';
import { playsOf, setActivityDate, removeActivity } from '../plex/community.js';
import { setWatchedEverywhere } from '../plex/shared.js';
import { serverOf } from '../session.js';
import { error, warn } from '../util/log.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sub = film => (film.year ? String(film.year) : '');
const longAgo = when => Date.now() - when.getTime() > 10 * 60 * 1000;

// The entry plex.tv made for a viewing marked at `since` (unix seconds) moved
// to `when`. It shows up some seconds after (a server's mark: up to ~15 s).
async function dateNewEntry(id, since, when, tries = 12) {
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(2500);
    const plays = await playsOf(id, 1).catch(() => []);
    const p = plays.find(x => x.at >= since - 120);
    if (p) { await setActivityDate(p.id, Math.floor(when.getTime() / 1000)); return true; }
  }
  warn('watched: no watch history entry to date for ' + id);
  return false;
}

// Every entry of it out of your watch history, and unmarked in plex.tv.
async function forget(id) {
  const plays = await playsOf(id);
  for (const p of plays) await removeActivity(p.id);
  await markUnwatched(id);
}

// item: a film on your server. onChange() once its watched state changed (the
// page reloads); the dating in plex.tv goes on after that.
export function logLibraryWatched(item, onChange) {
  const film = { title: item.title, year: item.year };
  showDatePick({
    title: 'Watched ' + (item.title || ''), subtitle: 'Which day?', oldest: earliestFor(item.year),
    onSave: async when => {
      const since = Math.floor(Date.now() / 1000);
      try {
        await setWatchedEverywhere(item, true);
      } catch (e) { error('mark watched failed', e); return; }
      if (onChange) onChange();
      const id = discoverId(item);
      if (id && longAgo(when)) dateNewEntry(id, since, when).catch(e => error('watched: dating failed', e));
      showRating({
        title: film.title || 'Rate', subtitle: sub(film), value: item.userRating || 0,
        onSave: r => serverOf(item).rate(item.ratingKey, r).then(() => { serverOf(item).invalidate(); if (onChange) onChange(); }, e => error('rating failed', e)),
      });
    },
  });
}

// item: a film on your server, watched: not after all. Asks first.
export function unwatchLibrary(item, onChange) {
  showMenu({
    title: 'Mark ' + (item.title || 'it') + ' unwatched?', subtitle: 'It comes out of your watch history and the Diary.',
    items: [
      { label: 'Mark unwatched', run: async () => {
        try {
          await setWatchedEverywhere(item, false);
        } catch (e) { error('mark unwatched failed', e); return; }
        if (onChange) onChange();
        const id = discoverId(item);
        if (id) forget(id).catch(e => error('unwatch: plex.tv failed', e));
      } },
      { label: 'Cancel', run: () => {} },
    ],
  });
}

// film: { id (discover id), title, year, rating (1–10, 0 none) }.
// onDone({ watched, rating }) once saved.
export function logWatched(film, onDone) {
  showDatePick({
    title: 'Watched ' + (film.title || ''), subtitle: 'Which day?', oldest: earliestFor(film.year),
    onSave: async when => {
      try {
        const since = Math.floor(Date.now() / 1000);
        await markWatched(film.id);
        // Moved to the day unless it's for now.
        if (longAgo(when)) await dateNewEntry(film.id, since, when, 4);
      } catch (e) {
        error('watched failed', e);
        return;
      }
      if (onDone) onDone({ watched: true, rating: film.rating || 0 });
      showRating({
        title: film.title || 'Rate', subtitle: sub(film), value: film.rating || 0,
        onSave: r => rateDiscover(film.id, r).then(() => { if (onDone) onDone({ watched: true, rating: r > 0 ? r : 0 }); }, e => error('rating failed', e)),
      });
    },
  });
}

// Its latest entry in your watch history moved to another day.
export async function redate(film, onDone) {
  const plays = await playsOf(film.id).catch(e => { error('watch history failed', e); return null; });
  if (!plays) return;
  if (!plays.length) { showMenu({ title: film.title || '', subtitle: 'It isn’t in your watch history.', items: [{ label: 'OK', run: () => {} }] }); return; }
  showDatePick({
    title: 'Watched ' + (film.title || ''), subtitle: 'Which day?', value: new Date(plays[0].at * 1000), oldest: earliestFor(film.year),
    onSave: when => setActivityDate(plays[0].id, Math.floor(when.getTime() / 1000))
      .then(() => { if (onDone) onDone(Math.floor(when.getTime() / 1000)); }, e => error('date change failed', e)),
  });
}

// Not watched after all: unmarked in plex.tv, and every entry of it taken out
// of your watch history (so out of the Diary). Asks first.
export function unwatch(film, onDone) {
  showMenu({
    title: 'Mark ' + (film.title || 'it') + ' unwatched?', subtitle: 'It comes out of your watch history and the Diary.',
    items: [
      { label: 'Mark unwatched', run: async () => {
        try {
          await forget(film.id);
        } catch (e) { error('unwatch failed', e); return; }
        if (onDone) onDone();
      } },
      { label: 'Cancel', run: () => {} },
    ],
  });
}

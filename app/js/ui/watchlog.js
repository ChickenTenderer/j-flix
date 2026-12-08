// Watched in plex.tv, for a film not on your server (its Details page, the
// Diary): logged on the day you pick, then rated if you like; or taken back.
// plex.tv marks it watched dated now (discover.js markWatched); the entry it
// puts in your watch history is then moved to the day (community.js).
import { showDatePick } from './datepick.js';
import { showRating } from './rating.js';
import { showMenu } from './menu.js';
import { markWatched, markUnwatched, rateDiscover } from '../plex/discover.js';
import { playsOf, setActivityDate, removeActivity } from '../plex/community.js';
import { error } from '../util/log.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sub = film => (film.year ? String(film.year) : '');

// film: { id (discover id), title, year, rating (1–10, 0 none) }.
// onDone({ watched, rating }) once saved.
export function logWatched(film, onDone) {
  showDatePick({
    title: 'Watched ' + (film.title || ''), subtitle: 'Which day?',
    onSave: async when => {
      try {
        await markWatched(film.id);
        // Its entry takes a moment to show in the history; moved unless it's for now.
        if (Date.now() - when.getTime() > 10 * 60 * 1000) {
          let plays = [];
          for (let i = 0; i < 4 && !plays.length; i++) {
            if (i) await sleep(1000);
            plays = await playsOf(film.id, 1);
          }
          if (plays.length) await setActivityDate(plays[0].id, Math.floor(when.getTime() / 1000));
          else error('watched: no history entry to date for ' + film.id);
        }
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
    title: 'Watched ' + (film.title || ''), subtitle: 'Which day?', value: new Date(plays[0].at * 1000),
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
          const plays = await playsOf(film.id);
          for (const p of plays) await removeActivity(p.id);
          await markUnwatched(film.id);
        } catch (e) { error('unwatch failed', e); return; }
        if (onDone) onDone();
      } },
      { label: 'Cancel', run: () => {} },
    ],
  });
}

// Smart Hub Preview: Continue Watching and Recently Added as tiles above the
// app in the TV's home bar. service/service.js hands them to the system;
// choosing a tile opens (or plays) the item through readDeepLink().
import { isTizen } from './tizen.js';
import { log, warn } from '../util/log.js';
import { pref } from '../util/prefs.js';
import { DEV, DEV_HOST } from '../config.js';

const SERVICE = 'JFlixApp01.preview';
const TILES = 12;

let last = null; // [server, hubs], so a Settings change can republish

function tile(server, item, play, poster) {
  const ep = item.type === 'episode';
  // Hide spoilers: Summaries and pictures (ui/tile.js spoilerPicture): blurred here too.
  const hide = ep && !item.viewCount && pref('hideSpoilers') && pref('spoilerPictures');
  const image = poster
    ? server.image(ep ? item.grandparentThumb || item.thumb : item.thumb, 400, 600)
    : server.image(ep ? item.thumb : item.art || item.thumb, 640, 360, hide ? { blur: 40 } : undefined);
  return {
    title: ep ? item.grandparentTitle : item.title,
    // Poster tiles are narrow: the episode's own title doesn't fit.
    subtitle: ep ? 'S' + item.parentIndex + ' · E' + item.index + (poster ? '' : '  ' + (hide && pref('spoilerTitles') ? 'Episode ' + item.index : item.title)) : String(item.year || ''),
    image_url: image,
    image_ratio: poster ? '2by3' : '16by9',
    // Selecting still plays (via action_data); is_playable would only add
    // Smart Hub's play badge over the art.
    action_data: JSON.stringify({ ratingKey: item.ratingKey, play }),
    is_playable: false,
  };
}

const resumable = hb => /continue|ondeck/i.test(hb.hubIdentifier);
const usable = hb => hb.Metadata && hb.Metadata.some(m => m.ratingKey && !m.seerr);
export const PREVIEW_MAX = 5;

// Settings → Home → Rows in the home bar: Home's rows by id, in Home's
// order. Not chosen yet: Continue Watching and the recently added films and
// shows, as before.
function chosen(hubs) {
  const ids = pref('previewRows');
  if (Array.isArray(ids)) return hubs.filter(hb => ids.indexOf(hb.hubIdentifier) >= 0 && usable(hb)).slice(0, PREVIEW_MAX);
  const pick = re => hubs.find(hb => re.test(hb.hubIdentifier) && usable(hb));
  return [pick(/continue/) || pick(/ondeck/), pick(/movies?\.recent/), pick(/(tv|television|shows?)\.recent/)].filter(Boolean);
}

// The rows that can go in the home bar (Home's, as last shown): [{ id, title, on }].
export function previewChoices() {
  const hubs = last ? last[1].filter(usable) : [];
  const on = chosen(hubs);
  return hubs.map(hb => ({ id: hb.hubIdentifier, title: hb.title, on: on.indexOf(hb) >= 0 }));
}

// hubs: Home's rows, as Home shows them.
export function publishPreview(server, hubs) {
  last = [server, hubs];
  if (!isTizen) return;
  const poster = pref('previewTiles') === 'poster';
  const sections = chosen(hubs).map(hub => ({
    title: hub.title,
    tiles: hub.Metadata.filter(m => m.ratingKey && !m.seerr).slice(0, TILES).map(it => tile(server, it, resumable(hub), poster)),
  }));
  if (!sections.length) return;
  // What the service needs to fetch the same rows again by itself when the
  // TV starts it (J-FLIX focused in the home bar) with J-FLIX closed: Plex's
  // rows have a key; J-FLIX's own rows don't and keep their last tiles.
  const recipe = {
    uri: server.uri, token: server.token, poster, devLog: DEV && DEV_HOST ? 'http://' + DEV_HOST + '/log' : '',
    sections: chosen(hubs).map(hub => ({ title: hub.title, key: hub.key && !/^shelf:|^jflix\./.test(hub.hubIdentifier) ? hub.key : '', play: resumable(hub) })),
  };
  send(JSON.stringify({ sections }), sections, false, JSON.stringify(recipe));
}

// The service is a single instance: starting it while it is still handling the
// previous tiles fails (two quick refreshes in a row did that). So one publish
// at a time, the newest waits its turn, identical tiles aren't sent again, and
// a failure is retried once.
let inFlight = false;
let pending = null;   // newest tiles that arrived while one was in flight
let published = '';   // what the service last accepted
const REPLY_TIMEOUT = 20000;
const RETRY_DELAY = 15000;

function send(json, sections, retried, recipe) {
  if (inFlight) { pending = [json, sections, recipe]; return; }
  if (json === published) return;
  inFlight = true;
  let done = false;
  const finish = ok => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    inFlight = false;
    if (ok) published = json;
    const next = pending;
    pending = null;
    if (next) send(next[0], next[1], false, next[2]);
    else if (!ok && !retried) setTimeout(() => send(json, sections, true, recipe), RETRY_DELAY);
  };
  const guard = setTimeout(() => { warn('preview service did not reply'); finish(false); }, REPLY_TIMEOUT);
  try {
    const data = [new tizen.ApplicationControlData('preview', [json])].concat(recipe ? [new tizen.ApplicationControlData('recipe', [recipe])] : []);
    const ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/pick', null, null, null, data);
    tizen.application.launchAppControl(ctl, SERVICE,
      () => {},
      e => { warn('preview service failed', e.name, e.message); finish(false); },
      {
        onsuccess: reply => {
          const status = reply.map(d => d.key + '=' + d.value.join(',')).join(' | ');
          log('preview', sections.map(s => s.title + ' ' + s.tiles.length).join(', ') + ':', status);
          finish(/status=ok/.test(status));
        },
        onfailure: () => { warn('preview service replied with failure'); finish(false); },
      });
  } catch (e) {
    warn('preview publish failed', e.message);
    finish(false);
  }
}

// Send the last tiles again (after the tile style changes in Settings).
export function republishPreview() {
  if (last) publishPreview(last[0], last[1]);
}

// The tile the app was opened from, if any: { ratingKey, play }.
export function readDeepLink() {
  if (!isTizen) return null;
  try {
    const req = tizen.application.getCurrentApplication().getRequestedAppControl();
    const d = req && req.appControl.data.find(x => x.key === 'PAYLOAD');
    if (!d) return null;
    const link = JSON.parse(JSON.parse(d.value[0]).values);
    log('deep link', JSON.stringify(link));
    return link && link.ratingKey ? link : null;
  } catch (e) {
    return null;
  }
}

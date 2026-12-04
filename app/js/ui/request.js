// The Request menu (Seerr), as on Apple TV: where a title stands, and Request
// for what can still be asked for. A movie: Request. A show: the season in
// question (a missing season's or episode's), all its missing seasons, or
// one of them. A missing episode: Sonarr can fetch it alone (Seerr's admins).
import { showMenu } from './menu.js';
import * as icons from './icons.js';
import { episodeLabel } from '../util/format.js';
import { error } from '../util/log.js';
import * as seerr from '../plex/seerr.js';

const ok = { icon: icons.check, label: 'OK', run: () => {} };
const say = (title, text) => showMenu({ title, subtitle: text, items: [ok] });

// What a page's Request button says once asked for ("Waiting for approval",
// "Downloading 40%"): a season's or a movie's state, else ''.
export async function requestLabel(item) {
  if (!seerr.enabled()) return '';
  const ref = await seerr.refFor(item).catch(() => null);
  if (!ref) return '';
  const t = await seerr.title(ref).catch(() => null);
  if (!t) return '';
  if (ref.season != null) {
    const s = t.seasons.find(x => x.number === ref.season);
    return s ? seerr.statusLabel(s.status) : '';
  }
  return ref.type === 'movie' ? seerr.statusLabel(t.status) : '';
}

// onChange: after a request went in (the page shows the new state).
export async function openRequest(item, onChange) {
  const name = item.type === 'season' ? item.parentTitle || '' : item.type === 'episode' ? item.grandparentTitle || '' : item.title || '';
  if (!seerr.enabled()) { say('Requests', 'Add your Seerr address in Settings → Library → Requests.'); return; }
  let open = true;
  const waiting = showMenu({ title: name, subtitle: 'Asking Seerr…', items: [{ icon: icons.close, label: 'Close', run: () => {} }], onClose: () => { open = false; } });
  const done = m => { if (!open) return; waiting.close(); showMenu(m); };
  try {
    const ref = await seerr.refFor(item);
    if (!ref) { done({ title: name, subtitle: 'Seerr can\'t be asked for this one: Plex has no TMDB id for it.', items: [ok] }); return; }
    const t = await seerr.title(ref);
    const m = ref.type === 'movie' ? movieMenu(t, onChange) : showMenu_(t, onChange);
    if (item.type === 'episode') await addEpisode(m, item, t, onChange);
    done(m);
  } catch (e) {
    done({ title: name, subtitle: e.message, items: [ok] });
  }
}

// An episode: which one. Sonarr can fetch it alone (Seerr's admins);
// otherwise it comes with its season.
async function addEpisode(m, item, t, onChange) {
  const label = episodeLabel(item);
  let row = null;
  const ep = t.tvdb && item.parentIndex != null && item.index != null
    ? await seerr.sonarrEpisode(t.tvdb, item.parentIndex, item.index).catch(() => null) : null;
  if (ep) {
    if (ep.hasFile) row = { icon: icons.check, label: 'This episode  ·  downloaded', stay: true, run: () => {} };
    else if (ep.progress != null) row = { icon: icons.download, label: 'This episode  ·  downloading ' + Math.round(ep.progress * 100) + '%', stay: true, run: () => {} };
    else {
      row = { icon: icons.plusCircle, label: ep.monitored ? 'Just this episode (Sonarr): search again' : 'Just this episode (Sonarr)',
        run: () => seerr.requestEpisode(ep).then(() => {
          say(t.name, label + ' is on its way: Sonarr is searching for it.');
          if (onChange) onChange();
        }, e => say('Couldn\'t request ' + label, e.message)) };
    }
  }
  if (row) {
    // Seerr's season request stays first (it's what shows in Seerr); Sonarr after it.
    const at = m.items[0] && /^Request season/.test(m.items[0].label) ? 1 : 0;
    m.items.splice(at, 0, row);
    m.focus = 0;
    m.subtitle = label + '  ' + (item.title || '') + '\nA single episode goes to Sonarr, so Seerr won\'t list it';
  } else {
    m.subtitle = label + '  ' + (item.title || '') + '\nSeerr asks for whole seasons: it comes with season ' + (item.parentIndex || 0);
  }
}

function movieMenu(t, onChange) {
  const items = [];
  if (seerr.requestable(t.status)) items.push({ icon: icons.plusCircle, label: 'Request', run: () => submit(t, null, onChange) });
  if (t.status.request === 4 && t.status.requestId) items.push({ icon: icons.restart, label: 'Try again', run: () => retry(t.status.requestId, t.name, onChange) });
  // Something to choose: Cancel leaves without asking; nothing to choose: OK.
  items.push(items.length ? { icon: icons.close, label: 'Cancel', run: () => {} } : ok);
  return { title: t.name, subtitle: seerr.describe(t.status, 'Not in your library'), items };
}

function iconFor(st) {
  if (st.media === 5) return icons.check;
  if (st.progress != null) return icons.download;
  if (st.request === 3 || st.request === 4) return icons.alert;
  return icons.clockIcon;
}

function showMenu_(t, onChange) {
  const items = [];
  const open = t.seasons.filter(s => seerr.requestable(s.status));
  const n = t.ref.season;
  const asked = n != null ? t.seasons.find(s => s.number === n) : null;
  if (asked) {
    if (seerr.requestable(asked.status)) items.push({ icon: icons.plusCircle, label: 'Request season ' + n, run: () => submit(t, [n], onChange) });
    else if (asked.status.request === 4 && asked.status.requestId) {
      items.push({ icon: icons.restart, label: 'Request season ' + n + ' again (it failed)', run: () => retry(asked.status.requestId, t.name, onChange) });
    }
  }
  if (open.length > 1 || (open.length === 1 && n == null)) {
    const label = open.length === t.seasons.length ? 'Request the whole show' : open.length === 1 ? 'Request season ' + open[0].number : 'Request the ' + open.length + ' missing seasons';
    items.push({ icon: icons.plusCircle, label, run: () => submit(t, open.map(s => s.number), onChange) });
  }
  const lead = items.length;
  if (items.length) items.push(null);
  // Each season and where it stands; OK on one that can be asked for requests it.
  let focus = null;
  t.seasons.forEach(s => {
    const st = s.status;
    if (asked === s && lead === 0) focus = items.filter(Boolean).length;
    if (seerr.requestable(st)) items.push({ icon: icons.uncheck, label: s.name + '  ·  not requested', run: () => submit(t, [s.number], onChange) });
    else if (st.request === 4 && st.requestId) items.push({ icon: icons.restart, label: s.name + '  ·  failed: try again', run: () => retry(st.requestId, t.name, onChange) });
    else items.push({ icon: iconFor(st), label: s.name + '  ·  ' + (seerr.statusLabel(st) || 'Requested'), stay: true, run: () => {} });
  });
  const sub = asked ? asked.name + ': ' + seerr.describe(asked.status, 'not requested') : seerr.describe(t.status, 'Not requested');
  return { title: t.name, subtitle: sub, items, focus };
}

function retry(id, name, onChange) {
  seerr.retry(id).then(() => {
    say(name, 'Sent again. If it fails again, Seerr\'s log (Settings → Logs) says why.');
    if (onChange) onChange();
  }, e => say('Couldn\'t try ' + name + ' again', e.message));
}

function submit(t, seasons, onChange) {
  seerr.requestTitle(t, seasons).then(status => {
    const what = seasons ? (seasons.length === 1 ? 'Season ' + seasons[0] : seasons.length + ' seasons') : t.name;
    const next = status === 1 ? 'It waits for approval in Seerr.' : status === 2 ? 'Approved: Seerr has sent it on to be downloaded.' : 'Seerr takes it from here.';
    say(t.name, what + ' requested. ' + next);
    if (onChange) onChange();
  }, e => { error('request failed', e); say('Couldn\'t request ' + t.name, e.message); });
}

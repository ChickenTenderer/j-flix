// A show's audio and subtitle languages (its menu → Audio and subtitles…):
// ◀▶ change each row, Back or OK on Done saves. On your own server as its
// admin they're the show's settings in Plex (for everyone, its apps too);
// elsewhere on this TV for you (player/tracks.js).
import { showMenu, relabel } from './menu.js';
import * as icons from './icons.js';
import { serverOf } from '../session.js';
import { pref } from '../util/prefs.js';
import { LANGUAGES, languageName, sameLang, showTrackPrefs, setShowTrackPrefs, showPrefsOnServer } from '../player/tracks.js';
import { error, log } from '../util/log.js';

const SUBTITLES = [['', 'As usual'], ['off', 'Off'], ['foreign', 'For foreign audio'], ['always', 'Always']];

// item: a show, season or episode (the show's languages either way).
export async function openShowTracks(item, admin) {
  const srv = serverOf(item);
  const showKey = item.type === 'show' ? item.ratingKey : item.type === 'season' ? item.parentRatingKey : item.grandparentRatingKey;
  const name = item.type === 'show' ? item.title : item.type === 'season' ? item.parentTitle : item.grandparentTitle;
  if (!srv || !showKey) return;
  const start = await showTrackPrefs(srv, showKey).catch(() => ({ audio: '', subtitles: '', subLang: '' }));
  const p = Object.assign({}, start);
  // The show's own languages first (from an episode), then the rest.
  const heard = await languagesIn(srv, showKey).catch(() => []);
  const langs = heard.concat(LANGUAGES.map(l => l[0]).filter(c => !heard.some(h => sameLang(h, c))));
  const step = (list, now, dir) => list[(Math.max(0, list.indexOf(now)) + dir + list.length) % list.length];

  const audioList = [''].concat(langs);
  const audioLabel = () => 'Audio: ' + (p.audio ? languageName(p.audio) : 'As usual');
  const subLabel = () => 'Subtitles: ' + SUBTITLES.find(s => s[0] === (p.subtitles || ''))[1];
  const subLangList = [''].concat(langs);
  const subLangLabel = () => 'Subtitle language: ' + (p.subLang ? languageName(p.subLang) : languageName(pref('preferredLanguage')) + ' (preferred)');

  const audio = { icon: icons.audio, label: audioLabel(), stay: true };
  audio.adjust = dir => { p.audio = step(audioList, p.audio || '', dir); relabel(audio, audioLabel()); };
  audio.run = () => audio.adjust(1);
  const subs = { icon: icons.subtitles, label: subLabel(), stay: true };
  subs.adjust = dir => { p.subtitles = step(SUBTITLES.map(s => s[0]), p.subtitles || '', dir); relabel(subs, subLabel()); };
  subs.run = () => subs.adjust(1);
  const subLang = { icon: icons.subtitles, label: subLangLabel(), stay: true };
  subLang.adjust = dir => { p.subLang = step(subLangList, p.subLang || '', dir); relabel(subLang, subLangLabel()); };
  subLang.run = () => subLang.adjust(1);

  const onServer = showPrefsOnServer(srv, admin);
  showMenu({
    title: name || 'Audio and subtitles',
    subtitle: (onServer ? 'For everyone, in Plex’s apps too' : 'For you, on this TV') + '. “As usual”: as you pick while watching, else the library’s rule.',
    items: [audio, subs, subLang, null, { icon: icons.check, label: 'Done', run: () => {} }],
    onClose: () => {
      if (p.audio === start.audio && p.subtitles === start.subtitles && p.subLang === start.subLang) return;
      setShowTrackPrefs(srv, showKey, p, admin).then(
        () => log('show languages: ' + name + ' audio ' + (p.audio || '-') + ', subtitles ' + (p.subtitles || '-') + ' ' + (p.subLang || '')),
        e => error('show languages failed', e));
    },
  });
}

// The audio and subtitle languages of the show's first episode (ISO 639-2).
async function languagesIn(srv, showKey) {
  const mc = await srv.get('/library/metadata/' + showKey + '/allLeaves', { 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 1 });
  const ep = (mc.Metadata || [])[0];
  if (!ep) return [];
  const full = await srv.metadata(ep.ratingKey);
  const streams = [].concat(...(full.Media || []).map(m => [].concat(...(m.Part || []).map(pt => pt.Stream || []))));
  const out = [];
  streams.filter(s => (s.streamType === 2 || s.streamType === 3) && s.languageCode).forEach(s => {
    if (!out.some(c => sameLang(c, s.languageCode))) out.push(s.languageCode);
  });
  return out;
}

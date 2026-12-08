// A show's audio and subtitles, set on its page, for every episode you
// haven't picked tracks for yourself; else what the server picks by your
// Plex account's settings (plex/tracklangs.js).
import * as store from '../util/store.js';
import { session, serverOf } from '../session.js';
import { log } from '../util/log.js';

// The languages on offer (ISO 639-2, as Plex names streams).
// The third: the two-letter form.
export const LANGUAGES = [
  ['eng', 'English', 'en'], ['swe', 'Swedish', 'sv'], ['nor', 'Norwegian', 'no'], ['dan', 'Danish', 'da'], ['fin', 'Finnish', 'fi'],
  ['deu', 'German', 'de'], ['fra', 'French', 'fr'], ['spa', 'Spanish', 'es'], ['ita', 'Italian', 'it'], ['nld', 'Dutch', 'nl'],
  ['por', 'Portuguese', 'pt'], ['pol', 'Polish', 'pl'], ['rus', 'Russian', 'ru'], ['jpn', 'Japanese', 'ja'], ['kor', 'Korean', 'ko'],
  ['zho', 'Chinese', 'zh'], ['hin', 'Hindi', 'hi'], ['ara', 'Arabic', 'ar'], ['tur', 'Turkish', 'tr'],
];
// The two-letter form (a stream's languageTag), for languages Plex hasn't a 639-2 code for.
export const toTag = code => { const l = LANGUAGES.find(x => sameLang(x[0], code)); return l ? l[2] : ''; };
const streamIs = (s, lang) => sameLang(s.languageCode, lang) || (!!s.languageTag && String(s.languageTag).split('-')[0].toLowerCase() === toTag(lang));

// The same language whichever ISO 639-2 form Plex used (ger/deu…).
const BIBLIOGRAPHIC = {
  ger: 'deu', fre: 'fra', chi: 'zho', dut: 'nld', cze: 'ces', gre: 'ell', per: 'fas', rum: 'ron', slo: 'slk',
  ice: 'isl', alb: 'sqi', arm: 'hye', baq: 'eus', bur: 'mya', geo: 'kat', mac: 'mkd', mao: 'mri', may: 'msa',
  tib: 'bod', wel: 'cym', nob: 'nor', nno: 'nor',
};
const norm = c => { const l = String(c).toLowerCase(); return BIBLIOGRAPHIC[l] || l; };
export const sameLang = (a, b) => !!a && !!b && norm(a) === norm(b);

let displayNames = null;
export const languageName = code => {
  const l = LANGUAGES.find(x => sameLang(x[0], code));
  if (l) return l[1];
  try { // others by the engine's names (ces → Czech), else the code
    if (!displayNames) displayNames = new Intl.DisplayNames(['en'], { type: 'language' });
    return displayNames.of(norm(code)) || code;
  } catch (e) { return code; }
};

// --- A show's audio and subtitles --------------------------------------------
// Set on the show's page (⋯): { audio: a language or '' (your account's),
// subtitle: '' (your account's), 'off' or a language }. Kept on this TV, per
// server and user. An episode you picked tracks for yourself (on its page or
// while watching) keeps those: Plex saves them for that episode.

const who = srv => (srv ? srv.id : '') + ':' + ((session.user && session.user.uuid) || '') + ':';
const showKeyOf = item => item.type === 'show' ? item.ratingKey : item.type === 'season' ? item.parentRatingKey
  : item.type === 'episode' ? item.grandparentRatingKey : null;

export function showTracks(item) {
  const k = showKeyOf(item);
  const t = k ? store.get('showTracks:' + who(serverOf(item)) + k, null) : null;
  return { audio: (t && t.audio) || '', subtitle: (t && t.subtitle) || '' };
}
export function setShowTracks(item, t) {
  const k = showKeyOf(item);
  if (!k) return;
  store.set('showTracks:' + who(serverOf(item)) + k, t.audio || t.subtitle ? { audio: t.audio || '', subtitle: t.subtitle || '' } : undefined);
}

const label = s => [s.displayTitle, s.extendedDisplayTitle, s.title].filter(Boolean).join(' ');
// The file's flag, else the name ("Forced", "Signs & Songs").
export const isForced = s => !!s.forced || /forced|signs/i.test(label(s));
export const isSDH = s => !!s.hearingImpaired || /sdh|hearing/i.test(label(s)) || /\bCC\b/.test(label(s));
const notCommentary = s => !/commentary/i.test(s.displayTitle || '');

// You picked a track for this episode yourself: the show's choice leaves it be.
export function recordChoice(item) {
  if (item.type === 'episode' && item.ratingKey) store.set('trackPick:' + who(serverOf(item)) + item.ratingKey, 1);
}

// The audio and subtitle languages in a show (from its first episode,
// without specials): { audio: [...], subtitles: [...] } (ISO 639-2).
export async function showLanguages(item) {
  const srv = serverOf(item);
  const k = showKeyOf(item);
  const mc = await srv.get('/library/metadata/' + k + '/allLeaves', { 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 6 });
  const ep = (mc.Metadata || []).find(e => e.parentIndex !== 0) || (mc.Metadata || [])[0];
  if (!ep) return { audio: [], subtitles: [] };
  const full = await srv.metadata(ep.ratingKey);
  const streams = [].concat(...(full.Media || []).map(m => [].concat(...(m.Part || []).map(pt => pt.Stream || []))));
  const langs = type => {
    const out = [];
    streams.filter(s => s.streamType === type && s.languageCode && !(type === 3 && isForced(s)) && !(type === 2 && !notCommentary(s)))
      .forEach(s => { if (!out.some(c => sameLang(c, s.languageCode))) out.push(s.languageCode); });
    return out;
  };
  return { audio: langs(2), subtitles: langs(3) };
}

// Before an episode plays: its tracks as the show's choice has them, unless
// you picked its own; saved on the server (so a conversion uses them) and
// marked selected in the part.
export async function applyTrackChoice(item, part) {
  if (!part || item.type !== 'episode') return false;
  const want = showTracks(item);
  if (!want.audio && !want.subtitle) return false;
  if (store.get('trackPick:' + who(serverOf(item)) + item.ratingKey, null)) return false;
  const streams = part.Stream || [];
  const audios = streams.filter(s => s.streamType === 2);
  const subs = streams.filter(s => s.streamType === 3);
  const cur = audios.find(s => s.selected) || audios[0];
  let audioId = null;
  if (want.audio && !(cur && streamIs(cur, want.audio))) {
    const pick = audios.find(s => streamIs(s, want.audio) && notCommentary(s));
    if (pick) audioId = pick.id;
  }
  const curSub = subs.find(s => s.selected);
  let subId = null;
  if (want.subtitle === 'off') {
    if (curSub) subId = 0;
  } else if (want.subtitle) {
    const full = subs.filter(s => streamIs(s, want.subtitle) && !isForced(s));
    const pick = full.find(s => !isSDH(s)) || full[0];
    if (pick && pick !== curSub) subId = pick.id;
  }
  if (audioId == null && subId == null) return false;
  await serverOf(item).selectStreams(part.id, { audioStreamID: audioId, subtitleStreamID: subId });
  if (audioId != null) audios.forEach(s => { s.selected = s.id === audioId; });
  if (subId != null) subs.forEach(s => { s.selected = s.id === subId; });
  log('tracks: ' + (item.title || '') + ' by the show\'s choice (audio ' + (audioId != null ? audioId : '-') + ', subtitles ' + (subId != null ? subId : '-') + ')');
  return true;
}

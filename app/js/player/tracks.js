// What you pick while watching (audio, subtitles or none) carries on to the
// rest of the show or to the movie next time, instead of each episode going
// back to what the server picks by your Plex account's settings
// (plex/tracklangs.js). Kept on this TV, per server and user.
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

export const languageName = code => (LANGUAGES.find(l => sameLang(l[0], code)) || [code, code])[1];

// --- What you picked ---------------------------------------------------------

// A show's (from any of its seasons or episodes) or a movie's.
function choiceKey(item) {
  const srv = serverOf(item);
  const who = 'tracks:' + (srv ? srv.id : '') + ':' + ((session.user && session.user.uuid) || '') + ':';
  const show = item.type === 'show' ? item.ratingKey : item.type === 'season' ? item.parentRatingKey
    : item.type === 'episode' ? item.grandparentRatingKey : null;
  if (show) return who + show;
  if (item.type === 'movie' && item.ratingKey) return who + 'movie:' + item.ratingKey;
  return null;
}

const label = s => [s.displayTitle, s.extendedDisplayTitle, s.title].filter(Boolean).join(' ');
// The file's flag, else the name ("Forced", "Signs & Songs").
export const isForced = s => !!s.forced || /forced|signs/i.test(label(s));
export const isSDH = s => !!s.hearingImpaired || /sdh|hearing/i.test(label(s)) || /\bCC\b/.test(label(s));
const notCommentary = s => !/commentary/i.test(s.displayTitle || '');

// Where you picked it: "S2 · E4" for an episode.
const whereOf = item => item.type === 'episode' && item.parentIndex != null && item.index != null ? 'S' + item.parentIndex + ' · E' + item.index : '';

// You picked an audio track, or a subtitle (null: off), for this title.
export function recordChoice(item, { audio, subtitle } = {}) {
  const k = choiceKey(item);
  if (!k) return;
  const c = store.get(k, null) || {};
  if (audio) { c.audio = audio.languageCode || null; c.audioWhere = whereOf(item); }
  if (subtitle !== undefined) {
    c.subtitle = subtitle ? subtitle.languageCode || 'und' : 'off';
    c.forced = !!subtitle && isForced(subtitle);
    c.sdh = !!subtitle && isSDH(subtitle);
    c.subWhere = whereOf(item);
  }
  store.set(k, c);
}

// What you picked for a show (from any of its seasons or episodes) or a
// movie: { audio, audioWhere, subtitle ('off' or a language), forced, sdh,
// subWhere }, or null.
export function savedChoice(item) {
  const k = choiceKey(item);
  const c = k ? store.get(k, null) : null;
  return c && (c.audio || c.subtitle) ? c : null;
}
export function forgetChoice(item) {
  const k = choiceKey(item);
  if (k) store.set(k, undefined);
}

// Before an episode or movie plays: the part's tracks as you picked them for
// the show or movie (else as the server picked them by your Plex account's
// settings); saved on the server (so a conversion uses them) and marked
// selected in the part.
export async function applyTrackChoice(item, part) {
  if (!part || (item.type !== 'episode' && item.type !== 'movie')) return false;
  const saved = savedChoice(item);
  if (!saved) return false;
  const streams = part.Stream || [];
  const audios = streams.filter(s => s.streamType === 2);
  const subs = streams.filter(s => s.streamType === 3);
  const cur = audios.find(s => s.selected) || audios[0];
  let audioId = null;
  if (saved.audio && !(cur && streamIs(cur, saved.audio))) {
    const pick = audios.find(s => streamIs(s, saved.audio) && notCommentary(s));
    if (pick) audioId = pick.id;
  }
  const curSub = subs.find(s => s.selected);
  let subId = null;
  if (saved.subtitle === 'off') {
    if (curSub) subId = 0;
  } else if (saved.subtitle) {
    const same = subs.filter(s => sameLang(s.languageCode, saved.subtitle));
    const pick = same.find(s => isForced(s) === saved.forced && isSDH(s) === saved.sdh) || same.find(s => isForced(s) === saved.forced) || same[0];
    if (pick && pick !== curSub) subId = pick.id;
  }
  if (audioId == null && subId == null) return false;
  await serverOf(item).selectStreams(part.id, { audioStreamID: audioId, subtitleStreamID: subId });
  if (audioId != null) audios.forEach(s => { s.selected = s.id === audioId; });
  if (subId != null) subs.forEach(s => { s.selected = s.id === subId; });
  log('tracks: ' + (item.title || '') + ' as you picked them (audio ' + (audioId != null ? audioId : '-') + ', subtitles ' + (subId != null ? subId : '-') + ')');
  return true;
}

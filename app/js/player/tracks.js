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
// A plex.tv tag (en, or eng) as the ISO 639-2 code streams carry (eng); unlisted ones stay as they are.
const langOf = tag => { const t = String(tag || '').split('-')[0].toLowerCase(); const l = LANGUAGES.find(x => x[2] === t); return l ? l[0] : t; };
const streamIs = (s, lang) => sameLang(s.languageCode, lang) || (!!s.languageTag && String(s.languageTag).split('-')[0].toLowerCase() === (toTag(lang) || String(lang).toLowerCase()));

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
  if ((item.type === 'episode' || item.type === 'movie') && item.ratingKey) store.set('trackPick:' + who(serverOf(item)) + item.ratingKey, 1);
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

// Plex's subtitle rules from your account (Settings → Audio & subtitles on
// plex.tv), for a title with no choice of yours. Auto-select: 0 Off, 1 with
// foreign audio (not your audio language), 2 always. Then the language, and
// the SDH and forced preferences. Returns the stream to select: its id, 0 for
// none, or null to leave the server's pick.
function accountSubtitle(subs, acct, audio) {
  const cur = subs.find(s => s.selected);
  const lang = langOf(acct.defaultSubtitleLanguage || acct.defaultAudioLanguage);
  const home = langOf(acct.defaultAudioLanguage || acct.defaultSubtitleLanguage);
  const foreign = !!audio && !!home && !streamIs(audio, home);
  const wanted = !!lang && (acct.autoSelectSubtitle === 2 || (acct.autoSelectSubtitle === 1 && foreign));
  const forced = acct.defaultSubtitleForced;
  const sdh = acct.defaultSubtitleAccessibility;
  const fits = s => (forced === 2 ? isForced(s) : forced === 3 ? !isForced(s) : true)
    && (sdh === 2 ? isSDH(s) : sdh === 3 ? !isSDH(s) : true);
  const fRank = s => (forced === 1 ? (isForced(s) ? 0 : 1) : forced === 0 ? (isForced(s) ? 1 : 0) : 0);
  const sRank = s => (sdh === 1 ? (isSDH(s) ? 0 : 1) : sdh === 0 ? (isSDH(s) ? 1 : 0) : 0);
  const cands = wanted ? subs.filter(s => streamIs(s, lang) && fits(s)).sort((a, b) => fRank(a) - fRank(b) || sRank(a) - sRank(b)) : [];
  if (!cands.length) return cur ? 0 : null;
  return cands[0] === cur ? null : cands[0].id;
}

// Which audio and subtitle streams will play for this title: your own pick
// (recordChoice), else the show's choice (episodes), else your Plex account's
// settings (acct), else the server's selected streams.
export function resolveTracks(item, part, acct) {
  const streams = (part && part.Stream) || [];
  const audios = streams.filter(s => s.streamType === 2);
  const subs = streams.filter(s => s.streamType === 3);
  const curAudio = audios.find(s => s.selected) || audios[0] || null;
  const curSub = subs.find(s => s.selected) || null;
  const picked = !!(item.ratingKey && store.get('trackPick:' + who(serverOf(item)) + item.ratingKey, null));
  if (picked || (item.type !== 'episode' && item.type !== 'movie')) return { audio: curAudio, sub: curSub, picked };
  const show = item.type === 'episode' ? showTracks(item) : { audio: '', subtitle: '' };
  const wantAudio = show.audio || (acct ? langOf(acct.defaultAudioLanguage) : '');
  let audio = curAudio;
  if (wantAudio && !(curAudio && streamIs(curAudio, wantAudio))) {
    const pick = audios.find(s => streamIs(s, wantAudio) && notCommentary(s));
    if (pick) audio = pick;
  }
  let sub = curSub;
  if (show.subtitle === 'off') {
    sub = null;
  } else if (show.subtitle) {
    const full = subs.filter(s => streamIs(s, show.subtitle) && !isForced(s));
    const pick = full.find(s => !isSDH(s)) || full[0];
    if (pick) sub = pick;
  } else if (acct) {
    const id = accountSubtitle(subs, acct, audio);
    if (id === 0) sub = null;
    else if (id != null) sub = subs.find(s => s.id === id) || curSub;
  }
  return { audio, sub, picked };
}

// Whether a subtitle track in the user's preferred language is available when
// subtitles are off by default (e.g. "French available" or "English forced available").
export function availableSubtitleLabel(subs, acct) {
  if (!acct || !subs.length) return 'Subtitles off';
  const lang = langOf(acct.defaultSubtitleLanguage || acct.defaultAudioLanguage);
  if (!lang) return 'Subtitles off';
  const matches = subs.filter(s => streamIs(s, lang));
  if (!matches.length) return 'Subtitles off';
  const name = languageName(lang);
  if (acct.defaultSubtitleForced === 2 && matches.some(isForced)) return name + ' forced available';
  return name + ' available';
}

// Before a title plays: its audio and subtitles as the show's choice has them
// (episodes), else as your Plex account's settings do; saved on the server (so
// a conversion uses them) and marked selected in the part. Your own pick
// (recordChoice) stands. acct: cachedTrackSettings(), or null before they load.
export async function applyTrackChoice(item, part, acct) {
  if (!part || (item.type !== 'episode' && item.type !== 'movie')) return false;
  const streams = part.Stream || [];
  const audios = streams.filter(s => s.streamType === 2);
  const subs = streams.filter(s => s.streamType === 3);
  const curAudio = audios.find(s => s.selected) || audios[0] || null;
  const curSub = subs.find(s => s.selected) || null;
  const { audio, sub, picked } = resolveTracks(item, part, acct);
  if (picked) return false;
  const audioId = audio && audio !== curAudio ? audio.id : null;
  const subId = sub !== curSub ? (sub ? sub.id : 0) : null;
  if (audioId == null && subId == null) return false;
  if (audioId != null) audios.forEach(s => { s.selected = s.id === audioId; });
  if (subId != null) subs.forEach(s => { s.selected = s.id === subId; });
  // Saved on the server in the background (selectStreams never rejects): the
  // stream URL names the tracks itself, so playback doesn't wait for the save.
  serverOf(item).selectStreams(part.id, { audioStreamID: audioId, subtitleStreamID: subId });
  log('tracks: ' + (item.title || '') + ' by your choice or your account (audio ' + (audioId != null ? audioId : '-') + ', subtitles ' + (subId != null ? subId : '-') + ')');
  return true;
}

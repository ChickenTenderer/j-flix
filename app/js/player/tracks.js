// Which audio and subtitle tracks a title starts with:
// - your choice for the show or movie: pick English subtitles (or none, or
//   the Japanese audio) once and the next episodes play the same, instead of
//   each going back to what the server had for it;
// - else its library's rule (Settings → Playback → Audio and subtitles):
//   English audio and no subtitles for Movies, Japanese audio with English
//   subtitles for Anime.
// Each track on its own. Kept on this TV, per server (and user for choices).
import * as store from '../util/store.js';
import { pref } from '../util/prefs.js';
import { session, serverOf, isShared } from '../session.js';
import { log } from '../util/log.js';

// The languages on offer (ISO 639-2, as Plex names streams).
export const LANGUAGES = [
  ['eng', 'English'], ['swe', 'Swedish'], ['nor', 'Norwegian'], ['dan', 'Danish'], ['fin', 'Finnish'],
  ['deu', 'German'], ['fra', 'French'], ['spa', 'Spanish'], ['ita', 'Italian'], ['nld', 'Dutch'],
  ['por', 'Portuguese'], ['pol', 'Polish'], ['rus', 'Russian'], ['jpn', 'Japanese'], ['kor', 'Korean'],
  ['zho', 'Chinese'], ['hin', 'Hindi'], ['ara', 'Arabic'], ['tur', 'Turkish'],
];

// The same language whichever ISO 639-2 form Plex used (ger/deu…).
const BIBLIOGRAPHIC = {
  ger: 'deu', fre: 'fra', chi: 'zho', dut: 'nld', cze: 'ces', gre: 'ell', per: 'fas', rum: 'ron', slo: 'slk',
  ice: 'isl', alb: 'sqi', arm: 'hye', baq: 'eus', bur: 'mya', geo: 'kat', mac: 'mkd', mao: 'mri', may: 'msa',
  tib: 'bod', wel: 'cym', nob: 'nor', nno: 'nor',
};
const norm = c => { const l = String(c).toLowerCase(); return BIBLIOGRAPHIC[l] || l; };
export const sameLang = (a, b) => !!a && !!b && norm(a) === norm(b);

export const languageName = code => (LANGUAGES.find(l => sameLang(l[0], code)) || [code, code])[1];
const preferred = () => pref('preferredLanguage');

// --- Library rules ----------------------------------------------------------
// audio: '' Plex's choice, 'original' the file's first audio, 'preferred'
// the preferred language when the file has it.
// subtitles: '' Plex's choice, 'off', 'forced' (in the audio's language),
// 'foreign' (the preferred language when the audio is another, else only
// forced ones), 'always', 'sdh' (for the hard of hearing).

export function audioChoices() {
  return { '': 'Plex\'s choice', original: 'Original', preferred: languageName(preferred()) };
}
export function subtitleChoices() {
  const l = languageName(preferred());
  return { '': 'Plex\'s choice', off: 'Off', forced: 'Forced only', foreign: l + ' for foreign audio', always: l, sdh: l + ' SDH' };
}

const ruleKey = section => 'libraryTracks:' + (session.server ? session.server.id : '') + ':' + section;

export function libraryRule(section) {
  const r = store.get(ruleKey(section), null) || {};
  return {
    audio: r.audio in audioChoices() ? r.audio : '',
    subtitles: r.subtitles in subtitleChoices() ? r.subtitles : '',
  };
}

export function setLibraryRule(section, r) {
  store.set(ruleKey(section), r.audio || r.subtitles ? { audio: r.audio, subtitles: r.subtitles } : undefined);
}

// --- Your choices -----------------------------------------------------------

function choiceKey(item) {
  const srv = serverOf(item);
  const who = 'tracks:' + (srv ? srv.id : '') + ':' + ((session.user && session.user.uuid) || '') + ':';
  if (item.type === 'episode' && item.grandparentRatingKey) return who + item.grandparentRatingKey;
  if (item.type === 'movie' && item.ratingKey) return who + 'movie:' + item.ratingKey;
  return null;
}

const label = s => [s.displayTitle, s.extendedDisplayTitle, s.title].filter(Boolean).join(' ');
// The file's flag, else the name ("Forced", "Signs & Songs").
export const isForced = s => !!s.forced || /forced|signs/i.test(label(s));
export const isSDH = s => !!s.hearingImpaired || /sdh|hearing/i.test(label(s)) || /\bCC\b/.test(label(s));
const notCommentary = s => !/commentary/i.test(s.displayTitle || '');

// You picked an audio track, or a subtitle (null: off), for this title.
export function recordChoice(item, { audio, subtitle } = {}) {
  const k = choiceKey(item);
  if (!k) return;
  const c = store.get(k, null) || {};
  if (audio) c.audio = audio.languageCode || null;
  if (subtitle !== undefined) {
    c.subtitle = subtitle ? subtitle.languageCode || 'und' : 'off';
    c.forced = !!subtitle && isForced(subtitle);
    c.sdh = !!subtitle && isSDH(subtitle);
  }
  store.set(k, c);
}

// A library rule's subtitle (null: none), in the preferred language.
function ruleSubtitle(want, subs, audioLang) {
  const lang = preferred();
  const mine = subs.filter(s => sameLang(s.languageCode, lang) && !isForced(s));
  const forced = l => {
    const f = subs.filter(isForced);
    return f.find(s => sameLang(s.languageCode, l)) || (l ? null : f[0] || null);
  };
  switch (want) {
    case 'forced': return forced(audioLang);
    // In the language already: only what's forced (signs, other languages spoken).
    case 'foreign': return sameLang(audioLang, lang) ? forced(lang) : mine.find(s => !isSDH(s)) || mine[0] || forced(lang);
    case 'always': return mine.find(s => !isSDH(s)) || mine[0] || null;
    case 'sdh': return mine.find(isSDH) || mine[0] || null;
    default: return null; // off
  }
}

// Before an episode or movie plays: the part's tracks as you chose them for
// the show or movie, else as its library's rule has them; saved on the
// server (so a conversion uses them) and marked selected in the part.
export async function applyTrackChoice(item, part) {
  if (!part || (item.type !== 'episode' && item.type !== 'movie')) return false;
  const k = choiceKey(item);
  const saved = k ? store.get(k, null) : null;
  // The rules are for your own libraries (a shared server's are numbered its own way).
  const rule = item.librarySectionID && !isShared(item) ? libraryRule(item.librarySectionID) : { audio: '', subtitles: '' };
  if (!saved && !rule.audio && !rule.subtitles) return false;
  const streams = part.Stream || [];
  const audios = streams.filter(s => s.streamType === 2);
  const subs = streams.filter(s => s.streamType === 3);
  const cur = audios.find(s => s.selected) || audios[0];
  let audioId;
  let subId;
  const wantLang = (saved && saved.audio) || (rule.audio === 'preferred' ? preferred() : null);
  if (wantLang) {
    const pick = !sameLang(cur && cur.languageCode, wantLang) && audios.find(s => sameLang(s.languageCode, wantLang) && notCommentary(s));
    if (pick) audioId = pick.id;
  } else if (rule.audio === 'original') {
    // Plex doesn't say which is the original: the file's first (as releases have it).
    const pick = audios.find(notCommentary);
    if (pick && pick !== cur) audioId = pick.id;
  }
  const curSub = subs.find(s => s.selected);
  if (saved && saved.subtitle) {
    if (saved.subtitle === 'off') {
      if (curSub) subId = 0;
    } else {
      const same = subs.filter(s => sameLang(s.languageCode, saved.subtitle));
      const pick = same.find(s => isForced(s) === saved.forced && isSDH(s) === saved.sdh) || same.find(s => isForced(s) === saved.forced) || same[0];
      if (pick && pick !== curSub) subId = pick.id;
    }
  } else if (rule.subtitles) {
    // What the audio will be in, after the rule's own choice.
    const audio = (audioId != null && audios.find(s => s.id === audioId)) || cur;
    const pick = ruleSubtitle(rule.subtitles, subs, audio && audio.languageCode);
    if (pick) { if (pick !== curSub) subId = pick.id; } else if (curSub) subId = 0;
  }
  if (audioId == null && subId == null) return false;
  await serverOf(item).selectStreams(part.id, { audioStreamID: audioId, subtitleStreamID: subId });
  if (audioId != null) audios.forEach(s => { s.selected = s.id === audioId; });
  if (subId != null) subs.forEach(s => { s.selected = s.id === subId; });
  log('tracks: ' + (item.title || '') + (saved ? ' as you chose them' : ' by its library\'s rule') +
    ' (audio ' + (audioId != null ? audioId : '-') + ', subtitles ' + (subId != null ? subId : '-') + ')');
  return true;
}

// A title's original name in Latin letters (Settings → Title pages → Original
// title): 千と千尋の神隠し → Sen to Chihiro no Kamikakushi.
//
// Kanji and Chinese characters can't be read without a dictionary, so the
// romanization comes from the title's English Wikipedia article first (found
// by its IMDb id through Wikidata): the lead's {{Nihongo}}, {{Infobox Chinese}}
// p=, {{Korean}} rr= or {{langx}} translit= for that name. Without one, the
// scripts that follow rules are converted here: Japanese kana (Hepburn),
// Korean (Revised Romanization), Cyrillic and Greek. Anything else: null.
// Answers are kept on the TV for 90 days (a miss for a week).
import * as store from '../util/store.js';
import { warn } from '../util/log.js';

const KEEP_MS = 90 * 86400000;
const KEEP_MISS_MS = 7 * 86400000;
const pending = new Map();

const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{M}\s]*$/u;
export const isLatin = s => LATIN.test(s || '');

// Only what's in the cache, without asking anyone (undefined: not looked up yet).
export function cachedLatin(item) {
  const o = (item && item.originalTitle || '').trim();
  if (!o || isLatin(o)) return null;
  const hit = store.get('latin:' + o);
  return hit && Date.now() - hit.at < (hit.text ? KEEP_MS : KEEP_MISS_MS) ? hit.text : undefined;
}

export function latinTitle(item) {
  const o = (item && item.originalTitle || '').trim();
  if (!o || isLatin(o)) return Promise.resolve(null);
  const cached = cachedLatin(item);
  if (cached !== undefined) return Promise.resolve(cached);
  if (!pending.has(o)) {
    pending.set(o, fromWikipedia(item, o).catch(e => { warn('Latin title from Wikipedia failed', e.message); return null; })
      .then(text => {
        const out = text || local(o);
        store.set('latin:' + o, { at: Date.now(), text: out || null });
        pending.delete(o);
        return out || null;
      }));
  }
  return pending.get(o);
}

// --- English Wikipedia ------------------------------------------------------

const api = (host, params) => fetch('https://' + host + '/w/api.php?' + Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&') + '&format=json&origin=*')
  .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });

async function fromWikipedia(item, o) {
  const imdb = ((item.Guid || []).map(g => g.id).find(id => /^imdb:\/\//.test(id)) || '').slice(7);
  if (!imdb) return null;
  const found = await api('www.wikidata.org', { action: 'query', list: 'search', srsearch: 'haswbstatement:P345=' + imdb, srlimit: 1 });
  const q = ((found.query && found.query.search) || [])[0];
  if (!q) return null;
  const ent = await api('www.wikidata.org', { action: 'wbgetentities', ids: q.title, props: 'sitelinks', sitefilter: 'enwiki' });
  const page = (((ent.entities || {})[q.title] || {}).sitelinks || {}).enwiki;
  if (!page) return null;
  const lead = await api('en.wikipedia.org', { action: 'parse', page: page.title, prop: 'wikitext', section: 0, redirects: 1 });
  return romanizationIn((lead.parse && lead.parse.wikitext && lead.parse.wikitext['*']) || '', o);
}

// Every {{template}} in the text, nested ones too, as [name, positional[], named{}].
function templates(text) {
  const out = [];
  const walk = s => {
    for (let i = 0; i < s.length - 1; i++) {
      if (s[i] !== '{' || s[i + 1] !== '{') continue;
      let depth = 0, j = i;
      for (; j < s.length - 1; j++) {
        if (s[j] === '{' && s[j + 1] === '{') { depth++; j++; } else if (s[j] === '}' && s[j + 1] === '}') { depth--; j++; if (!depth) break; }
      }
      const body = s.slice(i + 2, j - 1);
      walk(body);
      const parts = [];
      let d = 0, start = 0;
      for (let k = 0; k < body.length; k++) {
        const two = body.substr(k, 2);
        if (two === '{{' || two === '[[') { d++; k++; } else if (two === '}}' || two === ']]') { d--; k++; } else if (body[k] === '|' && !d) { parts.push(body.slice(start, k)); start = k + 1; }
      }
      parts.push(body.slice(start));
      const named = {};
      const positional = [];
      parts.slice(1).forEach(p => {
        const m = /^\s*([\w -]+?)\s*=([\s\S]*)$/.exec(p);
        if (m) named[m[1].toLowerCase()] = m[2].trim(); else positional.push(p.trim());
      });
      out.push([parts[0].trim().toLowerCase(), positional, named]);
      i = j;
    }
  };
  walk(text);
  return out;
}

const plain = s => (s || '').replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, '').replace(/<[^>]+>/g, '').replace(/\{\{!\}\}/g, '|')
  .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/'{2,}/g, '').replace(/\{\{[^}]*\}\}/g, '').replace(/\s+/g, ' ').trim();
const squash = s => plain(s).normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');

// The romanization the article gives for this name, or null.
function romanizationIn(text, o) {
  const want = squash(o);
  const same = native => { const n = squash(native); return !!n && !!want && (n === want || n.includes(want) || want.includes(n)); };
  // Latin letters, not a flag ({{Korean/auto|rr=yes}} means "work it out": done here) nor Jyutping's tone digits.
  const good = r => { const t = plain(r); return t && /\p{Script=Latin}/u.test(t) && isLatin(t) && !/^(yes|no|y|n)$/i.test(t) && !/=|\d[a-z]|[a-z]\d/i.test(t) ? t : null; };
  const all = templates(text);
  for (const [name, pos, named] of all) {
    let native = '', roman = '';
    if (/^nihongo/.test(name)) { native = pos[1]; roman = pos[2] || named.romaji || named.hepburn; }
    else if (/^(infobox )?chinese$|^(lang-)?zh$/.test(name)) { native = [named.t, named.s, named.c, named.chi].filter(Boolean).join(' '); roman = named.p || named.pinyin; }   // traditional or simplified
    else if (/^(infobox )?korean|^ko-hhrm$/.test(name)) { native = named.hangul || named.hangug || ''; roman = named.rr; }   // also Korean/auto
    else if (name === 'langx') { native = pos[1]; roman = named.translit || named.tr || pos[2]; }   // {{langx|fa|text|translit}}
    else if (/^lang-/.test(name)) { native = pos[0]; roman = named.translit || named.tr || pos[1]; }
    else continue;
    const r = good(roman);
    if (r && same(native)) return r.charAt(0).toUpperCase() + r.slice(1);
  }
  // An infobox's own fields (Infobox film: japanese = … / hepburn = …).
  for (const [, , named] of all) {
    const native = named.japanese || named.kanji || named.native_name || '';
    const r = good(named.hepburn || named.romaji || named.romanized);
    if (r && same(native)) return r.charAt(0).toUpperCase() + r.slice(1);
  }
  return null;
}

// --- Converted here ---------------------------------------------------------

export function local(o) {
  let s = o.normalize('NFKC');
  if (/[぀-ヿ]/.test(s)) s = kana(s);
  if (/[가-힣]/.test(s)) s = hangul(s);
  if (/[Ѐ-ӿ]/.test(s)) s = cyrillic(s);
  if (/[Ͱ-Ͽἀ-῿]/.test(s)) s = greek(s);
  s = s.replace(/\s+/g, ' ').trim();
  if (!isLatin(s)) return null; // kanji, Arabic, Thai…: not without a dictionary
  return s.replace(/(^|[^\p{L}\p{M}'’])(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase());
}

// Japanese kana, Hepburn: ー lengthens the vowel before it (ā), っ doubles the
// next consonant, ・ is a space. Words aren't split (no dictionary).
const KANA = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no', は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo', ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', ゐ: 'i', ゑ: 'e', を: 'o', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo', ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po', ゔ: 'vu',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ゎ: 'wa',
};
const PAIRS = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', しゃ: 'sha', しゅ: 'shu', しょ: 'sho', ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo', みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo', ぢゃ: 'ja', ぢゅ: 'ju', ぢょ: 'jo', びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  // Katakana's extra sounds (written here in hiragana).
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du', うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
  ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo', しぇ: 'she', じぇ: 'je', ちぇ: 'che', つぁ: 'tsa', つぃ: 'tsi', つぇ: 'tse', つぉ: 'tso', でゅ: 'dyu', いぇ: 'ye',
};
const MACRON = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' };
function kana(s) {
  // Katakana as hiragana (same table), keeping ー.
  s = s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/・/g, ' ');
  let out = '';
  let double = false;
  for (let i = 0; i < s.length; i++) {
    const two = s.substr(i, 2);
    let r = PAIRS[two];
    if (r) i++; else r = KANA[s[i]];
    if (s[i] === 'っ' || s[i] === 'ッ') { double = true; continue; }
    if (s[i] === 'ー') { const v = out.slice(-1); out = MACRON[v] ? out.slice(0, -1) + MACRON[v] : out; continue; }
    if (r == null) { out += s[i]; double = false; continue; }
    if (double) { out += r.startsWith('ch') ? 't' : r[0]; double = false; }
    out += r;
  }
  return out;
}

// Korean, Revised Romanization: a final consonant before a silent ㅇ moves over
// (살아 → sara); the common sound changes at syllable edges.
const INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const MEDIAL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];
// Before a vowel: what the final sounds like as the next syllable's start ([stays, moves]).
const CARRY = [null, ['', 'g'], ['', 'kk'], ['k', 's'], ['', 'n'], ['n', 'j'], ['n', ''], ['', 'd'], ['', 'r'], ['l', 'g'], ['l', 'm'], ['l', 'b'], ['l', 's'], ['l', 't'], ['l', 'p'], ['l', ''],
  ['', 'm'], ['', 'b'], ['p', 's'], ['', 's'], ['', 'ss'], null, ['', 'j'], ['', 'ch'], ['', 'k'], ['', 't'], ['', 'p'], ['', '']];
function hangul(s) {
  const syl = [...s].map(c => {
    const n = c.charCodeAt(0) - 0xac00;
    return n >= 0 && n < 11172 ? { i: Math.floor(n / 588), m: Math.floor((n % 588) / 28), f: n % 28 } : c;
  });
  let out = '';
  syl.forEach((x, k) => {
    if (typeof x === 'string') { out += x; return; }
    const prev = syl[k - 1];
    let start = INITIAL[x.i];
    if (prev && typeof prev !== 'string') {
      if (x.i === 11 && CARRY[prev.f]) start = CARRY[prev.f][1];         // moved over
      else if (x.i === 5 && (prev.f === 4 || prev.f === 8)) start = 'l';   // ㄴㄹ / ㄹㄹ → ll
      else if (x.i === 5 && prev.f) start = 'n';                          // ㄹ after other finals → n
    }
    let end = FINAL[x.f];
    const next = syl[k + 1];
    if (next && typeof next !== 'string') {
      if (next.i === 11 && CARRY[x.f]) end = CARRY[x.f][0];                                // what stays when the rest moves over
      else if (next.i === 2 || next.i === 6) end = { k: 'ng', t: 'n', p: 'm' }[end] || end;   // before ㄴ ㅁ: nasal
      else if (next.i === 5 && x.f === 4) end = 'l';                                          // ㄴ before ㄹ
    }
    out += start + MEDIAL[x.m] + end;
  });
  return out;
}

// Cyrillic (Russian, Ukrainian, Serbian…): the usual English spelling.
const CYR = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', ђ: 'đ', е: 'e', ё: 'yo', є: 'ye', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'yi', й: 'y', ј: 'j', к: 'k', л: 'l', љ: 'lj',
  м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'ć', у: 'u', ў: 'w', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', џ: 'dž', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
function cyrillic(s) {
  return [...s].map(c => {
    const low = c.toLowerCase();
    const r = CYR[low];
    if (r == null) return c;
    return c !== low && r ? r.charAt(0).toUpperCase() + r.slice(1) : r;
  }).join('');
}

// Greek, as in Greek film titles abroad (ELOT 743 without its accents).
const GR2 = { ου: 'ou', αι: 'ai', ει: 'ei', οι: 'oi', υι: 'yi', αυ: 'av', ευ: 'ev', μπ: 'b', ντ: 'nt', γγ: 'ng', γκ: 'gk', γχ: 'nch', τσ: 'ts', τζ: 'tz' };
const GR = { α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' };
function greek(s) {
  const t = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const two = t.substr(i, 2).toLowerCase();
    let r = GR2[two];
    if (r) i++; else r = GR[t[i].toLowerCase()];
    if (r == null) { out += t[i]; continue; }
    out += t[i] !== t[i].toLowerCase() ? r.charAt(0).toUpperCase() + r.slice(1) : r;
  }
  return out;
}

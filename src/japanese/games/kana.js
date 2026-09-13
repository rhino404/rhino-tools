// kana.js — pure kana tables + romaji→hiragana tokenizer for Kana Wordle.
// No DOM, no fetch, no storage. Fully unit-testable (tests/kana.test.mjs).
//
// Concepts:
//   family — consonant row of the BASE kana (が → 'ka', じ → 'sa', っ → 'ta'); ids match hiragana.json rows
//   col    — vowel column of the base kana ('a'|'i'|'u'|'e'|'o'); ん has none
//   base   — plain, large form (が→か, っ→つ, ゃ→や); used for the "close" hint
//   voice  — 'plain' | 'dakuten' | 'handakuten'
//   small  — true for っゃゅょ and ぁぃぅぇぉ

const VOWELS = ['a', 'i', 'u', 'e', 'o'];

// [family, plainRow, dakutenRow?, handakutenRow?] — romaji prefixes below
const ROWS = [
  ['a',  'あいうえお'],
  ['ka', 'かきくけこ', 'がぎぐげご'],
  ['sa', 'さしすせそ', 'ざじずぜぞ'],
  ['ta', 'たちつてと', 'だぢづでど'],
  ['na', 'なにぬねの'],
  ['ha', 'はひふへほ', 'ばびぶべぼ', 'ぱぴぷぺぽ'],
  ['ma', 'まみむめも'],
  ['ya', 'や ゆ よ'],
  ['ra', 'らりるれろ'],
  ['wa', 'わ   を'],
];

// Canonical (Hepburn) romaji per kana — used for labels and the round-trip test.
const CANON = {
  'し': 'shi', 'ち': 'chi', 'つ': 'tsu', 'ふ': 'fu', 'を': 'wo', 'じ': 'ji', 'ぢ': 'di', 'づ': 'du',
};

function romajiFor(ch, family, colIdx, voice) {
  if (CANON[ch]) return CANON[ch];
  const v = VOWELS[colIdx];
  if (family === 'a') return v;
  let c = family[0];
  if (voice === 'dakuten')     c = { k: 'g', s: 'z', t: 'd', h: 'b' }[c];
  if (voice === 'handakuten')  c = 'p';
  return c + v;
}

export const KANA_TABLE = [];
for (const [family, plain, daku, handaku] of ROWS) {
  const rows = [[plain, 'plain'], [daku, 'dakuten'], [handaku, 'handakuten']];
  for (const [chars, voice] of rows) {
    if (!chars) continue;
    [...chars].forEach((ch, i) => {
      if (ch === ' ') return;
      KANA_TABLE.push({
        kana: ch, romaji: romajiFor(ch, family, i, voice), family, col: VOWELS[i],
        base: [...plain][i], voice, small: false,
      });
    });
  }
}
KANA_TABLE.push({ kana: 'ん', romaji: 'n', family: 'n', col: null, base: 'ん', voice: 'plain', small: false });
// Small kana — っ ゃ ゅ ょ appear on the keyboard/in answers; small vowels are input-tolerance only.
const SMALL = [
  ['っ', 'つ', 'xtsu', 'ta', 'u'], ['ゃ', 'や', 'xya', 'ya', 'a'], ['ゅ', 'ゆ', 'xyu', 'ya', 'u'], ['ょ', 'よ', 'xyo', 'ya', 'o'],
  ['ぁ', 'あ', 'xa', 'a', 'a'], ['ぃ', 'い', 'xi', 'a', 'i'], ['ぅ', 'う', 'xu', 'a', 'u'], ['ぇ', 'え', 'xe', 'a', 'e'], ['ぉ', 'お', 'xo', 'a', 'o'],
];
for (const [kana, base, romaji, family, col] of SMALL) {
  KANA_TABLE.push({ kana, romaji, family, col, base, voice: 'plain', small: true });
}

export const KANA_INFO = new Map(KANA_TABLE.map(k => [k.kana, k]));
export const SMALL_VOWELS = new Set(['ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ']);
// Kana permitted inside an answer word (everything except small vowels).
export const ANSWER_KANA = new Set(KANA_TABLE.filter(k => !SMALL_VOWELS.has(k.kana)).map(k => k.kana));

export function kanaInfo(ch)    { return KANA_INFO.get(ch) || null; }
export function isHiragana(ch)  { return KANA_INFO.has(ch); }
export function splitKana(word) { return [...word]; }

export function sameBase(a, b) {
  const x = kanaInfo(a), y = kanaInfo(b);
  return !!x && !!y && a !== b && x.base === y.base;
}
export function sameFamily(a, b) {
  const x = kanaInfo(a), y = kanaInfo(b);
  return !!x && !!y && x.family === y.family;
}
export function sameCol(a, b) {
  const x = kanaInfo(a), y = kanaInfo(b);
  return !!x && !!y && !!x.col && x.col === y.col;
}

// Variant cycles for the ゛゜小 modifier key. Order = plain → voiced → semi-voiced → small.
const VARIANT_CYCLES = (() => {
  const byBase = new Map();
  for (const k of KANA_TABLE) {
    if (SMALL_VOWELS.has(k.kana)) continue;
    if (!byBase.has(k.base)) byBase.set(k.base, []);
    byBase.get(k.base).push(k);
  }
  const order = { plain: 0, dakuten: 1, handakuten: 2 };
  const cycles = new Map();
  for (const [, list] of byBase) {
    list.sort((p, q) => (p.small - q.small) || (order[p.voice] - order[q.voice]));
    const chars = list.map(k => k.kana);
    for (const c of chars) cycles.set(c, chars);
  }
  return cycles;
})();
export function variantsOf(ch)   { return VARIANT_CYCLES.get(ch) || [ch]; }
export function cycleVariant(ch) {
  const v = variantsOf(ch);
  return v[(v.indexOf(ch) + 1) % v.length];
}

// On-screen keyboard: 10 columns (あ…わ) × 5 vowel rows; '' = spacer.
export const KEYBOARD_COLUMNS = [
  ['あ', 'い', 'う', 'え', 'お'], ['か', 'き', 'く', 'け', 'こ'], ['さ', 'し', 'す', 'せ', 'そ'],
  ['た', 'ち', 'つ', 'て', 'と'], ['な', 'に', 'ぬ', 'ね', 'の'], ['は', 'ひ', 'ふ', 'へ', 'ほ'],
  ['ま', 'み', 'む', 'め', 'も'], ['や', '', 'ゆ', '', 'よ'],   ['ら', 'り', 'る', 'れ', 'ろ'],
  ['わ', '', 'ん', '', 'を'],
];

// ── Romaji map ────────────────────────────────────────────────────────────────

export const ROMAJI_MAP = new Map();
function add(r, k) { if (!ROMAJI_MAP.has(r)) ROMAJI_MAP.set(r, k); }
for (const k of KANA_TABLE) if (k.kana !== 'ん') add(k.romaji, k.kana);
// alternates
const ALT = {
  si: 'し', ti: 'ち', tu: 'つ', hu: 'ふ', zi: 'じ', dji: 'ぢ', dzu: 'づ',
  ltsu: 'っ', xtu: 'っ', ltu: 'っ', lya: 'ゃ', lyu: 'ゅ', lyo: 'ょ',
  la: 'ぁ', li: 'ぃ', lu: 'ぅ', le: 'ぇ', lo: 'ぉ',
};
for (const [r, k] of Object.entries(ALT)) add(r, k);
// yōon: consonant-prefix + small ya/yu/yo
const YOON = [
  ['き', ['ky']], ['し', ['sh', 'sy']], ['ち', ['ch', 'ty']], ['に', ['ny']], ['ひ', ['hy']], ['み', ['my']], ['り', ['ry']],
  ['ぎ', ['gy']], ['じ', ['j', 'jy', 'zy']], ['ぢ', ['dy']], ['び', ['by']], ['ぴ', ['py']],
];
const SMALL_Y = { a: 'ゃ', u: 'ゅ', o: 'ょ' };
for (const [lead, prefixes] of YOON) {
  for (const p of prefixes) for (const [v, s] of Object.entries(SMALL_Y)) add(p + v, lead + s);
}
// Extended combos beginners may type
add('fa', 'ふぁ'); add('fi', 'ふぃ'); add('fe', 'ふぇ'); add('fo', 'ふぉ');
add('she', 'しぇ'); add('che', 'ちぇ'); add('je', 'じぇ');
add('tsa', 'つぁ'); add('tse', 'つぇ'); add('tso', 'つぉ');

const MAX_KEY = Math.max(...[...ROMAJI_MAP.keys()].map(k => k.length));
const PREFIXES = new Set();
for (const key of ROMAJI_MAP.keys()) for (let i = 1; i < key.length; i++) PREFIXES.add(key.slice(0, i));
PREFIXES.add('n'); PREFIXES.add('nn'); PREFIXES.add('ny');

const isVowel     = c => VOWELS.includes(c);
const isConsonant = c => /^[a-z]$/.test(c) && !isVowel(c);

// Full-width latin → ASCII, katakana → hiragana, lowercase, strip anything foreign.
export function normalizeInput(str) {
  let out = '';
  for (const ch of String(str)) {
    const cp = ch.codePointAt(0);
    let c = ch;
    if (cp >= 0xFF01 && cp <= 0xFF5E) c = String.fromCodePoint(cp - 0xFEE0);
    else if (cp >= 0x30A1 && cp <= 0x30F6) c = String.fromCodePoint(cp - 0x60);
    else if (cp === 0x30FC) continue; // ー has no hiragana equivalent
    c = c.toLowerCase();
    if (/^[a-z']$/.test(c) || KANA_INFO.has(c)) out += c;
  }
  return out;
}

// Greedy romaji → hiragana. Hiragana in the input passes through untouched.
// Returns committed kana, unconsumed trailing romaji, and whether that trailing text
// can still become a kana (invalid=false) or is a dead end (invalid=true).
export function tokenize(input) {
  const s = normalizeInput(input);
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (KANA_INFO.has(ch)) { out.push(ch); i++; continue; }
    const rest = s.slice(i);

    if (ch === "'") { i++; continue; } // stray apostrophe

    if (ch === 'n') {
      const nx = rest[1];
      if (nx === undefined) return { kana: out, pending: 'n', invalid: false };
      if (nx === "'") { out.push('ん'); i += 2; continue; }
      if (nx === 'n') {
        const nn = rest[2];
        if (nn === undefined) return { kana: out, pending: 'nn', invalid: false };
        if (isVowel(nn) || nn === 'y') { out.push('ん'); i += 1; continue; } // こんな
        out.push('ん'); i += 2; continue;                                    // かんじ
      }
      if (isVowel(nx)) { /* な-row: fall through to map */ }
      else if (nx === 'y') {
        const ny = rest[2];
        if (ny === undefined) return { kana: out, pending: 'ny', invalid: false };
        if (!isVowel(ny)) { out.push('ん'); i += 1; continue; }
      }
      else if (isConsonant(nx) || KANA_INFO.has(nx)) { out.push('ん'); i += 1; continue; }
    }

    // sokuon: doubled consonant (never n) or "tch"
    if (isConsonant(ch) && ch !== 'n' && (rest[1] === ch || (ch === 't' && rest[1] === 'c' && rest[2] === 'h'))) {
      out.push('っ'); i += 1; continue;
    }

    let matched = false;
    for (let len = Math.min(MAX_KEY, rest.length); len >= 1; len--) {
      const key = rest.slice(0, len);
      if (ROMAJI_MAP.has(key)) { out.push(...ROMAJI_MAP.get(key)); i += len; matched = true; break; }
    }
    if (matched) continue;

    // Unmatched: keep as pending (may complete later) or flag as dead-end.
    // Find the shortest tail that is still a valid prefix; anything before it is invalid.
    const pend = rest;
    return { kana: out, pending: pend, invalid: !PREFIXES.has(pend) };
  }
  return { kana: out, pending: '', invalid: false };
}

// Called on Enter / before an on-screen tap: a trailing n / nn becomes ん.
export function flush(pending) {
  if (pending === 'n' || pending === 'nn') return ['ん'];
  return [];
}

// Convenience for validators: romaji → kana string, or null if anything is left over.
export function romajiToKana(romaji) {
  const r = tokenize(romaji);
  const tail = flush(r.pending);
  if (r.pending && !tail.length) return null;
  return [...r.kana, ...tail].join('');
}

export function isValidAnswerWord(word, length) {
  const chars = splitKana(word);
  return chars.length === length && chars.every(c => ANSWER_KANA.has(c));
}

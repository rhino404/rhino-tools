// kana.test.mjs — romaji tokenizer + kana relationship tables.
// Run: node --test src/japanese/tests/kana.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  KANA_TABLE, KANA_INFO, ANSWER_KANA, kanaInfo, sameBase, sameFamily, sameCol,
  variantsOf, cycleVariant, tokenize, flush, romajiToKana, normalizeInput, isValidAnswerWord,
  KEYBOARD_COLUMNS,
} from '../games/kana.js';

const here = dirname(fileURLToPath(import.meta.url));

// ── Table ─────────────────────────────────────────────────────────────────────

test('table: 80 code points, all unique', () => {
  assert.equal(KANA_TABLE.length, 80);
  assert.equal(KANA_INFO.size, 80);
  assert.equal(ANSWER_KANA.size, 75); // minus 5 small vowels
});

test('table: relationships', () => {
  assert.deepEqual(kanaInfo('が'), { kana: 'が', romaji: 'ga', family: 'ka', col: 'a', base: 'か', voice: 'dakuten', small: false });
  assert.equal(kanaInfo('っ').base, 'つ');
  assert.equal(kanaInfo('ん').col, null);
  assert.equal(kanaInfo('を').family, 'wa');
  assert.equal(kanaInfo('ぱ').family, 'ha');
  assert.equal(kanaInfo('ぢ').family, 'ta');
  assert.equal(kanaInfo('ゐ'), null);
});

test('sameBase / sameFamily / sameCol', () => {
  assert.ok(sameBase('た', 'だ'));
  assert.ok(sameBase('ば', 'ぱ'));
  assert.ok(sameBase('つ', 'っ'));
  assert.ok(sameBase('や', 'ゃ'));
  assert.ok(!sameBase('か', 'か'), 'identical kana is not "close"');
  assert.ok(!sameBase('か', 'き'));
  assert.ok(sameFamily('き', 'か'));
  assert.ok(sameFamily('ぎ', 'こ'));
  assert.ok(!sameFamily('き', 'し'));
  assert.ok(sameCol('ま', 'か'));
  assert.ok(sameCol('ぴ', 'に'));
  assert.ok(!sameCol('ん', 'う'));
  assert.ok(!sameCol('ま', 'み'));
});

test('variant cycles are closed and ordered', () => {
  assert.deepEqual(variantsOf('か'), ['か', 'が']);
  assert.deepEqual(variantsOf('は'), ['は', 'ば', 'ぱ']);
  assert.deepEqual(variantsOf('つ'), ['つ', 'づ', 'っ']);
  assert.deepEqual(variantsOf('や'), ['や', 'ゃ']);
  assert.deepEqual(variantsOf('あ'), ['あ']);
  assert.equal(cycleVariant('か'), 'が');
  assert.equal(cycleVariant('が'), 'か');
  assert.equal(cycleVariant('ぱ'), 'は');
  assert.equal(cycleVariant('ん'), 'ん');
  for (const k of ANSWER_KANA) {
    const v = variantsOf(k);
    let c = k;
    for (let i = 0; i < v.length; i++) c = cycleVariant(c);
    assert.equal(c, k, `cycle for ${k} returns to start`);
  }
});

test('keyboard: 10 columns × 5 rows, every non-spacer key is answer kana', () => {
  assert.equal(KEYBOARD_COLUMNS.length, 10);
  const keys = KEYBOARD_COLUMNS.flat().filter(Boolean);
  assert.equal(keys.length, 46);
  for (const k of keys) assert.ok(ANSWER_KANA.has(k), k);
});

// ── Tokenizer ─────────────────────────────────────────────────────────────────

const cases = [
  ['kanojo', 'かのじょ'], ['gakkou', 'がっこう'], ['kyou', 'きょう'], ['tomodachi', 'ともだち'],
  ['enpitsu', 'えんぴつ'], ['shinbun', 'しんぶん'], ['konna', 'こんな'], ['kannji', 'かんじ'],
  ["kan'i", 'かんい'], ['matcha', 'まっちゃ'], ['xtsu', 'っ'], ['ltu', 'っ'], ['xya', 'ゃ'],
  ['chiisai', 'ちいさい'], ['ookii', 'おおきい'], ['zu', 'ず'], ['du', 'づ'], ['ji', 'じ'], ['di', 'ぢ'],
  ['tya', 'ちゃ'], ['jya', 'じゃ'], ['zya', 'じゃ'], ['sya', 'しゃ'], ['カノジョ', 'かのじょ'],
  ['ｋａｎｏｊｏ', 'かのじょ'], ['か no jo', 'かのじょ'], ['sensei', 'せんせい'], ['onna', 'おんな'],
  ['kinyou', 'きにょう'], ['kin\'you', 'きんよう'], ['hon', 'ほん'], ['tenki', 'てんき'], ['nihon', 'にほん'],
  ['wo', 'を'], ['KANOJO', 'かのじょ'], ['fuufu', 'ふうふ'], ['zasshi', 'ざっし'], ['kippu', 'きっぷ'],
];
for (const [input, expected] of cases) {
  test(`tokenize: ${input} → ${expected}`, () => {
    assert.equal(romajiToKana(input), expected);
  });
}

test('tokenize: pending / invalid states', () => {
  assert.deepEqual(tokenize('ky'), { kana: [], pending: 'ky', invalid: false });
  assert.deepEqual(tokenize('kak'), { kana: ['か'], pending: 'k', invalid: false });
  assert.deepEqual(tokenize('n'), { kana: [], pending: 'n', invalid: false });
  assert.deepEqual(tokenize('nn'), { kana: [], pending: 'nn', invalid: false });
  assert.deepEqual(tokenize('kq'), { kana: [], pending: 'kq', invalid: true });
  assert.deepEqual(tokenize('xt'), { kana: [], pending: 'xt', invalid: false });
  assert.deepEqual(flush('n'), ['ん']);
  assert.deepEqual(flush('nn'), ['ん']);
  assert.deepEqual(flush('ky'), []);
  assert.equal(romajiToKana('ky'), null);
});

test('normalizeInput strips foreign chars and ー', () => {
  assert.equal(normalizeInput('コーヒー'), 'こひ');
  assert.equal(normalizeInput('Ka-Na 123'), 'kana');
});

test('isValidAnswerWord', () => {
  assert.ok(isValidAnswerWord('がっこう', 4));
  assert.ok(isValidAnswerWord('かのじょ', 4));
  assert.ok(!isValidAnswerWord('かのじょ', 3));
  assert.ok(!isValidAnswerWord('コーヒー', 4));
  assert.ok(!isValidAnswerWord('ふぁいる', 4), 'small vowels not allowed in answers');
});

// Every hiragana.json entry round-trips through the tokenizer via its accepted romaji.
test('hiragana.json round-trip', () => {
  const data = JSON.parse(readFileSync(join(here, '../data/hiragana.json'), 'utf8'));
  for (const k of data.kana) {
    for (const r of k.accepts) {
      if (k.char === 'ん' && r === 'm') continue;   // 'm' alone is not a kana
      if (k.char === 'を' && r === 'o')  continue;   // 'o' → お by design
      if ((k.char === 'ぢ' && r === 'ji') || (k.char === 'づ' && r === 'zu')) continue; // ji/zu → じ/ず by design
      assert.equal(romajiToKana(r), k.char, `${r} → ${k.char}`);
    }
  }
});

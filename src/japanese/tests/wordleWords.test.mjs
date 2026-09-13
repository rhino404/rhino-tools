// wordleWords.test.mjs — schema + content validator for data/wordle-words.json.
// Runs with `npm test`, so it gates CI and pre-push. Coverage minimums are warnings
// until the list reaches its Phase-6 targets (see COVERAGE_STRICT).
// Run: node --test src/japanese/tests/wordleWords.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ANSWER_KANA, romajiToKana, splitKana } from '../games/kana.js';

const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(here, '../data/wordle-words.json'), 'utf8'));
const vocab = JSON.parse(readFileSync(join(here, '../data/vocab.json'), 'utf8'));
const vocabById = new Map(vocab.items.map(i => [i.id, i]));

const POS = new Set(['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'interjection', 'counter', 'expression']);
const TAGS = new Set(['people', 'food', 'places', 'time', 'nature', 'body', 'home', 'school', 'verbs', 'adjectives', 'adverbs', 'colors', 'animals', 'transport', 'misc']);
const TARGET_4 = 400, TARGET_3 = 120;
const four = data.words.filter(w => w.length === 4);
const three = data.words.filter(w => w.length === 3);
const COVERAGE_STRICT = four.length >= TARGET_4 && three.length >= TARGET_3;

// First 30 daily answers are frozen: past puzzles must never change.
// Update this snapshot ONLY when the schedule is intentionally re-seeded before launch.
const SCHEDULE_SNAPSHOT = ["kw-gakkou","kw-tomodachi","kw-sensei","kw-ookii","kw-tabemono","kw-nihongo","kw-gakusei","kw-yakitori","kw-mondai","kw-genkan","kw-tetsudau","kw-kaminoke","kw-hikouki","kw-raigetsu","kw-enpitsu","kw-akarui","kw-asatte","kw-wasureru","kw-mizuiro","kw-urusai","kw-shashin","kw-takusan","kw-keikan","kw-iroiro","kw-kangoshi","kw-maniau","kw-atsumaru","kw-suugaku","kw-onsen","kw-hatsuon"];

test('top-level shape', () => {
  assert.equal(data.version, '1.0');
  assert.equal(data.id, 'wordle-words');
  assert.match(data.epoch, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Array.isArray(data.words) && data.words.length > 0);
  assert.ok(Array.isArray(data.schedule));
});

test('every word: required fields, kana, reading round-trip, clue + example rules', () => {
  const seenWords = new Set(), seenIds = new Set();
  for (const w of data.words) {
    const ctx = `[${w.id || w.word}]`;
    for (const k of ['id', 'word', 'reading', 'kanji', 'meaning', 'clue', 'example', 'pos', 'jlpt', 'tags', 'length']) {
      assert.ok(k in w, `${ctx} missing ${k}`);
    }
    assert.match(w.id, /^kw-[a-z0-9-]+$/, `${ctx} id format`);
    assert.ok(!seenIds.has(w.id), `${ctx} duplicate id`); seenIds.add(w.id);
    assert.ok(!seenWords.has(w.word), `${ctx} duplicate word`); seenWords.add(w.word);

    const chars = splitKana(w.word);
    assert.ok([3, 4].includes(w.length), `${ctx} length must be 3 or 4`);
    assert.equal(chars.length, w.length, `${ctx} word/length mismatch`);
    for (const c of chars) assert.ok(ANSWER_KANA.has(c), `${ctx} kana ${c} not allowed`);
    assert.equal(romajiToKana(w.reading), w.word, `${ctx} reading "${w.reading}" does not produce the word`);

    assert.equal(typeof w.kanji, 'string');
    assert.ok(w.meaning.trim().length > 0, `${ctx} empty meaning`);
    assert.ok(w.clue.trim().length > 0 && w.clue.length <= 80, `${ctx} clue length`);
    assert.notEqual(w.clue.trim().toLowerCase(), w.meaning.trim().toLowerCase(), `${ctx} clue must differ from meaning`);
    const clueLC = w.clue.toLowerCase();
    assert.ok(!clueLC.includes(w.reading.replace(/'/g, '')), `${ctx} clue leaks reading`);
    assert.ok(!w.clue.includes(w.word), `${ctx} clue leaks kana`);
    if (w.kanji) assert.ok(!w.clue.includes(w.kanji), `${ctx} clue leaks kanji`);

    assert.ok(w.example && typeof w.example.ja === 'string' && typeof w.example.en === 'string', `${ctx} example shape`);
    // verbs / i-adjectives conjugate (はたらく → はたらきます), so accept the stem
    const stem = ['verb', 'adjective'].includes(w.pos) ? w.word.slice(0, -1) : w.word;
    assert.ok(w.example.ja.includes(stem), `${ctx} example.ja must contain the word (or its stem)`);
    assert.ok(w.example.en.trim().split(/\s+/).length <= 12, `${ctx} example.en > 12 words`);

    assert.ok(POS.has(w.pos), `${ctx} pos ${w.pos}`);
    assert.ok(['N5', 'N4'].includes(w.jlpt), `${ctx} jlpt ${w.jlpt}`);
    assert.ok(Array.isArray(w.tags) && w.tags.length > 0, `${ctx} tags`);
    for (const t of w.tags) assert.ok(TAGS.has(t), `${ctx} unknown tag ${t}`);

    if (w.vocabId) {
      const v = vocabById.get(w.vocabId);
      assert.ok(v, `${ctx} vocabId ${w.vocabId} not in vocab.json`);
      assert.equal(v.word, w.word, `${ctx} vocab word mismatch`);
    }
  }
});

test('schedule: unique, resolves to 4-kana words, snapshot frozen', () => {
  const byId = new Map(data.words.map(w => [w.id, w]));
  const seen = new Set();
  for (const id of data.schedule) {
    assert.ok(!seen.has(id), `schedule duplicate ${id}`); seen.add(id);
    const w = byId.get(id);
    assert.ok(w, `schedule id ${id} missing from words`);
    assert.equal(w.length, 4, `schedule id ${id} is not a 4-kana word`);
  }
  const unscheduled = four.filter(w => !seen.has(w.id));
  if (unscheduled.length) console.warn(`[wordle-words] ${unscheduled.length} four-kana words not yet scheduled — run: node data-pipeline/wordle-schedule.mjs`);
  if (SCHEDULE_SNAPSHOT.length) {
    assert.deepEqual(data.schedule.slice(0, SCHEDULE_SNAPSHOT.length), SCHEDULE_SNAPSHOT, 'first scheduled puzzles changed — past puzzles must never change');
  }
});

test(`coverage (${COVERAGE_STRICT ? 'strict' : 'warn-only'}): kana diversity and pool size`, () => {
  const count = (re) => four.filter(w => re.test(w.word)).length;
  const checks = [
    [`≥${TARGET_4} four-kana words (have ${four.length})`, four.length >= TARGET_4],
    [`≥${TARGET_3} three-kana words (have ${three.length})`, three.length >= TARGET_3],
    [`≥40 words with っ (have ${count(/っ/)})`, count(/っ/) >= 40],
    [`≥40 words with ゃゅょ (have ${count(/[ゃゅょ]/)})`, count(/[ゃゅょ]/) >= 40],
    [`≥60 words with dakuten/handakuten (have ${count(/[がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ]/)})`, count(/[がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ]/) >= 60],
    [`≥60 words with ん (have ${count(/ん/)})`, count(/ん/) >= 60],
  ];
  const hist = {};
  for (const w of four) for (const c of splitKana(w.word)) hist[c] = (hist[c] || 0) + 1;
  const gojuon = [...'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわん']; // を is particle-only, never inside a word
  const thin = gojuon.filter(c => (hist[c] || 0) < 5);
  checks.push([`every gojūon kana ≥5× (thin: ${thin.join('') || 'none'})`, thin.length === 0]);

  for (const [label, ok] of checks) {
    if (COVERAGE_STRICT) assert.ok(ok, label);
    else if (!ok) console.warn(`[wordle-words] coverage: ${label}`);
  }
});

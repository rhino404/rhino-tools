// wordleEngine.test.mjs — evaluation, key aggregation, game machine, day math, streaks, share.
// Run: node --test src/japanese/tests/wordleEngine.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateGuess, aggregateKeyStates, createWordleGame, isValidGuess,
  localDayNumber, dayIndexFor, puzzleNumber, msUntilLocalMidnight, answerIdForDay,
  recordDailyResult, effectiveStreak, winRate, pickPracticeWord, practiceWeight,
  buildShareText, winMessage, tileEmoji,
} from '../games/wordleEngine.js';

const ev = (g, a) => evaluateGuess([...g], [...a]);
const states = r => r.map(t => t.state);
const hints  = r => r.map(t => t.hint);

// ── evaluateGuess ─────────────────────────────────────────────────────────────

test('all correct', () => {
  const r = ev('かのじょ', 'かのじょ');
  assert.deepEqual(states(r), ['correct', 'correct', 'correct', 'correct']);
  assert.deepEqual(hints(r), [null, null, null, null]);
});

test('no overlap → all absent', () => {
  assert.deepEqual(states(ev('あいうえ', 'かのじょ')), ['absent', 'absent', 'absent', 'absent']);
});

test('present, frequency-limited: duplicate in guess, single in answer', () => {
  // answer has one か; guess has two か neither in place → only the first is present
  assert.deepEqual(states(ev('かかいい', 'いいかえ')), ['present', 'absent', 'present', 'present']);
});

test('correct consumes count before present', () => {
  // answer ここのか: guess こいここ → slot0 correct, slot2 correct, slot3 こ absent (both こ used)
  // slot0 correct consumes one こ; slot2 こ takes the remaining one (present); slot3 こ has none left
  assert.deepEqual(states(ev('こいここ', 'ここのか')), ['correct', 'absent', 'present', 'absent']);
});

test('duplicate in answer, both found', () => {
  assert.deepEqual(states(ev('こここい', 'ここのか')), ['correct', 'correct', 'absent', 'absent']);
  assert.deepEqual(states(ev('いここい', 'ここのか')), ['absent', 'correct', 'present', 'absent']);
});

test('close hint on absent: voicing and size variants', () => {
  // ん is a neutral filler: no family/col overlap with anything but itself
  assert.deepEqual(hints(ev('たんんん', 'だのじょ')), ['close', null, null, null]);   // た→だ
  assert.deepEqual(hints(ev('つんんん', 'っのじょ')), ['close', null, null, null]);   // つ→っ
  assert.deepEqual(hints(ev('やんんん', 'ゃのじょ')), ['close', null, null, null]);   // や→ゃ
  assert.deepEqual(hints(ev('ばんんん', 'ぱのじょ')), ['close', null, null, null]);   // ば→ぱ
});

test('close hint on a present tile', () => {
  // guess た at 0; answer だ at 0 and た at 3 → present + close
  const r = ev('たんんん', 'だのじた');
  assert.equal(r[0].state, 'present');
  assert.equal(r[0].hint, 'close');
});

test('row / col hints only on absent, precedence close > row > col', () => {
  assert.deepEqual(hints(ev('きんんん', 'かのじょ')), ['row', null, null, null]);   // き→か same family
  assert.deepEqual(hints(ev('まんんん', 'かのじょ')), ['col', null, null, null]);   // ま→か same vowel
  assert.deepEqual(hints(ev('がんんん', 'このじょ')), ['row', null, null, null]);   // が→こ same family (ka)
  assert.deepEqual(hints(ev('あんんん', 'んのじょ')), [null, null, null, null]);    // ん never hints
  assert.deepEqual(hints(ev('んいいい', 'あのじょ')), [null, null, 'col', null]);   // い→じ shares the i column
  assert.deepEqual(hints(ev('たいいい', 'だのじょ')), ['close', null, 'col', null]);
});

test('present tiles never get row/col', () => {
  // き present (answer has き at 3), slot0 answer か shares family → still no row hint
  const r = ev('きんんん', 'かのじき');
  assert.equal(r[0].state, 'present');
  assert.equal(r[0].hint, null);
});

// ── aggregateKeyStates ────────────────────────────────────────────────────────

test('key aggregation is monotonic and ignores row/col', () => {
  const rows = [
    ev('きいいい', 'かのじょ'),   // き absent+row → key absent
    ev('たいいい', 'だのじょ'),   // た absent+close → key close
    ev('いいたい', 'だたじょ'),   // た present (answer た at slot 1)
    ev('いいいい', 'かのじょ'),
  ];
  const k = aggregateKeyStates(rows);
  assert.equal(k['き'], 'absent');
  assert.equal(k['た'], 'present');
  assert.equal(k['い'], 'absent');
  const k2 = aggregateKeyStates([ev('たいいい', 'だのじょ')]);
  assert.equal(k2['た'], 'close');
  const k3 = aggregateKeyStates([ev('かいいい', 'かのじょ'), ev('いかいい', 'かのじょ')]);
  assert.equal(k3['か'], 'correct', 'never downgrades');
});

// ── game machine ──────────────────────────────────────────────────────────────

test('isValidGuess', () => {
  assert.deepEqual(isValidGuess([...'かのじょ']), { ok: true });
  assert.deepEqual(isValidGuess([...'かのじ']), { ok: false, error: 'length' });
  assert.deepEqual(isValidGuess([...'かのじA']), { ok: false, error: 'invalid-kana' });
});

test('game: win stops, lost at 6, restore from guesses', () => {
  const g = createWordleGame({ answer: 'かのじょ', answerId: 'kw-kanojo' });
  assert.equal(g.status, 'playing');
  assert.equal(g.submit([...'かのじ']).error, 'length');
  let r = g.submit([...'あいうえ']);
  assert.equal(r.ok, true); assert.equal(r.status, 'playing'); assert.equal(g.row, 1);
  r = g.submit([...'かのじょ']);
  assert.equal(r.status, 'won'); assert.equal(g.status, 'won');
  assert.equal(g.submit([...'あいうえ']).error, 'finished');

  const l = createWordleGame({ answer: 'かのじょ' });
  for (let i = 0; i < 6; i++) l.submit([...'あいうえ']);
  assert.equal(l.status, 'lost');
  assert.equal(l.submit([...'かのじょ']).error, 'finished');

  const restored = createWordleGame({ answer: 'かのじょ', guesses: ['あいうえ', 'かのじょ'] });
  assert.equal(restored.status, 'won');
  assert.equal(restored.evaluations.length, 2);
  assert.equal(restored.keyStates['か'], 'correct');
});

// ── day math ──────────────────────────────────────────────────────────────────

test('dayIndexFor: epoch clamp, consecutive days, DST', () => {
  const epoch = '2026-10-01';
  assert.equal(dayIndexFor(epoch, new Date(2026, 8, 30)), 0);   // before epoch clamps
  assert.equal(dayIndexFor(epoch, new Date(2026, 9, 1)), 0);
  assert.equal(dayIndexFor(epoch, new Date(2026, 9, 2, 23, 59)), 1);
  assert.equal(puzzleNumber(dayIndexFor(epoch, new Date(2026, 9, 31))), 31);
  // US DST ends 2026-11-01 — Nov 1 and Nov 2 must still be 1 day apart
  const a = localDayNumber(new Date(2026, 10, 1, 12)), b = localDayNumber(new Date(2026, 10, 2, 12));
  assert.equal(b - a, 1);
  assert.equal(localDayNumber(new Date(2026, 10, 1, 0, 30)), localDayNumber(new Date(2026, 10, 1, 23, 30)));
});

test('msUntilLocalMidnight', () => {
  const ms = msUntilLocalMidnight(new Date(2026, 9, 1, 23, 0, 0));
  assert.equal(ms, 60 * 60 * 1000);
});

test('answerIdForDay cycles', () => {
  const s = ['a', 'b', 'c'];
  assert.equal(answerIdForDay(0, s), 'a');
  assert.equal(answerIdForDay(4, s), 'b');
  assert.equal(answerIdForDay(0, []), null);
});

// ── stats / streak ────────────────────────────────────────────────────────────

const zero = () => ({ played: 0, wins: 0, currentStreak: 0, maxStreak: 0, lastPlayedDay: -1, lastWinDay: -1, distribution: [0, 0, 0, 0, 0, 0], failed: 0 });

test('streak: consecutive wins, gap day, loss resets', () => {
  let s = zero();
  s = recordDailyResult(s, { dayIndex: 10, won: true, guessCount: 3 });
  s = recordDailyResult(s, { dayIndex: 11, won: true, guessCount: 6 });
  assert.equal(s.currentStreak, 2); assert.equal(s.maxStreak, 2);
  assert.deepEqual(s.distribution, [0, 0, 1, 0, 0, 1]);
  s = recordDailyResult(s, { dayIndex: 13, won: true, guessCount: 1 }); // skipped day 12
  assert.equal(s.currentStreak, 1); assert.equal(s.maxStreak, 2);
  s = recordDailyResult(s, { dayIndex: 14, won: false });
  assert.equal(s.currentStreak, 0); assert.equal(s.failed, 1); assert.equal(s.played, 4);
  assert.equal(winRate(s), 75);
  assert.equal(effectiveStreak({ ...zero(), currentStreak: 5, lastWinDay: 20 }, 21), 5);
  assert.equal(effectiveStreak({ ...zero(), currentStreak: 5, lastWinDay: 20 }, 22), 0);
});

// ── practice picker ───────────────────────────────────────────────────────────

test('practiceWeight', () => {
  assert.equal(practiceWeight(undefined), 2);
  assert.equal(practiceWeight({ seen: 1, won: 0, lost: 1 }), 4);
  assert.equal(practiceWeight({ seen: 1, won: 0, lost: 0 }), 3);
  assert.equal(practiceWeight({ seen: 2, won: 2, lost: 0 }), 1);
});

test('pickPracticeWord: weighting, exclusion, recent, easy length', () => {
  const words = [
    { id: 'a', length: 4 }, { id: 'b', length: 4 }, { id: 'c', length: 4 }, { id: 'e', length: 3 },
  ];
  const stats = { a: { seen: 1, won: 0, lost: 1 }, b: { seen: 1, won: 1, lost: 0 } };
  // weights: a=4, b=1, c=2 → total 7. rng 0 → a; rng 0.6 (4.2) → b; rng 0.9 (6.3) → c
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0 }).id, 'a');
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0.6 }).id, 'b');
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0.9 }).id, 'c');
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0, exclude: ['a'] }).id, 'b');
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0, recent: ['a', 'b'] }).id, 'c');
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0, length: 3 }).id, 'e');
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0.99, onlyMissed: true }).id, 'a');
  assert.equal(pickPracticeWord(words, stats, { rng: () => 0, recent: ['a', 'b', 'c'] }).id, 'a', 'falls back when everything is recent');
  assert.equal(pickPracticeWord([], {}), null);
});

// ── share ─────────────────────────────────────────────────────────────────────

test('share text exact', () => {
  const rows = [ev('たのいい', 'だのじょ'), ev('だのじょ', 'だのじょ')];
  const txt = buildShareText({ puzzleNumber: 123, evaluations: rows, status: 'won', hardMode: true });
  assert.equal(txt, 'Kana Wordle #123 2/6 (hard)\n🟧🟩⬛⬛\n🟩🟩🟩🟩\nhttps://ryno.tools/japanese/wordle/');
  const lost = buildShareText({ puzzleNumber: 1, evaluations: rows.slice(0, 1), status: 'lost', mode: 'practice', light: true });
  assert.equal(lost, 'Kana Wordle Practice X/6\n🟧🟩⬜⬜\nhttps://ryno.tools/japanese/wordle/');
  assert.equal(tileEmoji({ state: 'present', hint: 'close' }), '🟨');
});

test('winMessage tiers', () => {
  assert.equal(winMessage(1), 'Genius! 天才!');
  assert.equal(winMessage(6), 'Phew! セーフ!');
  assert.equal(winMessage(99), 'Phew! セーフ!');
});

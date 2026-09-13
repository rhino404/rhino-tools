// wordleEngine.js — pure game rules for Kana Wordle. No DOM, no storage.
// Evaluation, keyboard aggregation, game state machine, day math, schedule lookup,
// stats/streak reducers, practice picker, share text. Tested in tests/wordleEngine.test.mjs.

import { sameBase, sameFamily, sameCol, splitKana, ANSWER_KANA } from './kana.js';

export const MAX_GUESSES = 6;
export const WORD_LENGTH = 4;

// ── Evaluation ────────────────────────────────────────────────────────────────
// tile: { kana, state: 'correct'|'present'|'absent', hint: null|'close'|'row'|'col' }
//   correct > present > close > row > col.  row/col only decorate absent tiles.
//   close may decorate present OR absent (the slot's answer kana is a voicing/size variant).
export function evaluateGuess(guess, answer) {
  const n = answer.length;
  const state = new Array(n).fill('absent');
  const counts = {};
  for (let i = 0; i < n; i++) {
    if (guess[i] === answer[i]) state[i] = 'correct';
    else counts[answer[i]] = (counts[answer[i]] || 0) + 1;
  }
  for (let i = 0; i < n; i++) {
    if (state[i] !== 'correct' && counts[guess[i]] > 0) { state[i] = 'present'; counts[guess[i]]--; }
  }
  return guess.map((g, i) => {
    let hint = null;
    if (state[i] !== 'correct') {
      const a = answer[i];
      if (sameBase(g, a)) hint = 'close';
      else if (state[i] === 'absent') {
        if (sameFamily(g, a)) hint = 'row';
        else if (sameCol(g, a)) hint = 'col';
      }
    }
    return { kana: g, state: state[i], hint };
  });
}

const RANK = { unknown: 0, absent: 1, close: 2, present: 3, correct: 4 };

// kana → best-known state for the on-screen keyboard. Monotonic; row/col never color keys.
export function aggregateKeyStates(evaluations) {
  const keys = {};
  for (const row of evaluations) for (const t of row) {
    const s = t.state === 'absent' && t.hint === 'close' ? 'close' : t.state;
    if (RANK[s] > RANK[keys[t.kana] || 'unknown']) keys[t.kana] = s;
  }
  return keys;
}

export function isValidGuess(tiles, length = WORD_LENGTH) {
  if (tiles.length !== length) return { ok: false, error: 'length' };
  if (!tiles.every(t => ANSWER_KANA.has(t))) return { ok: false, error: 'invalid-kana' };
  return { ok: true };
}

// ── Game state machine ────────────────────────────────────────────────────────
export function createWordleGame({ answer, answerId = null, mode = 'daily', maxGuesses = MAX_GUESSES, guesses = [] }) {
  const answerTiles = splitKana(answer);
  const length = answerTiles.length;
  let _guesses = [];
  let _evals = [];
  let _status = 'playing';

  function apply(tiles) {
    const ev = evaluateGuess(tiles, answerTiles);
    _guesses.push(tiles.join(''));
    _evals.push(ev);
    if (ev.every(t => t.state === 'correct')) _status = 'won';
    else if (_guesses.length >= maxGuesses) _status = 'lost';
  }
  for (const g of guesses) { if (_status === 'playing') apply(splitKana(g)); }

  return {
    get answer()      { return answer; },
    get answerId()    { return answerId; },
    get mode()        { return mode; },
    get length()      { return length; },
    get maxGuesses()  { return maxGuesses; },
    get guesses()     { return _guesses.slice(); },
    get evaluations() { return _evals.slice(); },
    get status()      { return _status; },
    get row()         { return _guesses.length; },
    get keyStates()   { return aggregateKeyStates(_evals); },
    validate(tiles)   { return isValidGuess(tiles, length); },
    submit(tiles) {
      if (_status !== 'playing') return { ok: false, error: 'finished' };
      const v = isValidGuess(tiles, length);
      if (!v.ok) return v;
      apply(tiles);
      return { ok: true, tiles: _evals[_evals.length - 1], status: _status, row: _guesses.length };
    },
  };
}

// ── Day math (local-midnight semantics, DST-safe) ─────────────────────────────
export function localDayNumber(d = new Date()) {
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}
export function parseEpoch(epoch) {
  const [y, m, d] = String(epoch).split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function dayIndexFor(epoch, d = new Date()) {
  return Math.max(0, localDayNumber(d) - localDayNumber(parseEpoch(epoch)));
}
export function puzzleNumber(dayIndex) { return dayIndex + 1; }
export function msUntilLocalMidnight(d = new Date()) {
  const t = new Date(d); t.setHours(24, 0, 0, 0);
  return t - d;
}
export function answerIdForDay(dayIndex, schedule) {
  if (!schedule?.length) return null;
  return schedule[dayIndex % schedule.length];
}

// ── Stats / streak reducers (pure) ────────────────────────────────────────────
export function recordDailyResult(stats, { dayIndex, won, guessCount }) {
  const s = { ...stats, distribution: [...stats.distribution] };
  s.played += 1;
  s.lastPlayedDay = dayIndex;
  if (won) {
    s.wins += 1;
    s.currentStreak = stats.lastWinDay === dayIndex - 1 ? stats.currentStreak + 1 : 1;
    s.maxStreak = Math.max(s.maxStreak, s.currentStreak);
    s.lastWinDay = dayIndex;
    s.distribution[Math.min(guessCount, s.distribution.length) - 1] += 1;
  } else {
    s.currentStreak = 0;
    s.failed += 1;
  }
  return s;
}
export function effectiveStreak(stats, todayIndex) {
  if (stats.lastWinDay < todayIndex - 1) return 0;
  return stats.currentStreak;
}
export function winRate(stats) {
  return stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;
}

// ── Practice picker (light spaced repetition) ─────────────────────────────────
// weight: lost>won 4 · seen-not-won 3 · unseen 2 · won 1. Excludes ids + recent ring.
export function practiceWeight(ws) {
  if (!ws || !ws.seen) return 2;
  if ((ws.lost || 0) > (ws.won || 0)) return 4;
  if (!ws.won) return 3;
  return 1;
}
export function pickPracticeWord(words, wordStats = {}, { exclude = [], recent = [], rng = Math.random, length = WORD_LENGTH, onlyMissed = false } = {}) {
  const skip = new Set([...exclude, ...recent]);
  let pool = words.filter(w => w.length === length && !skip.has(w.id));
  if (onlyMissed) {
    const missed = pool.filter(w => { const s = wordStats[w.id]; return s && (s.lost || 0) > (s.won || 0); });
    if (missed.length) pool = missed;
  }
  if (!pool.length) pool = words.filter(w => w.length === length && !exclude.includes(w.id));
  if (!pool.length) return null;
  const weights = pool.map(w => practiceWeight(wordStats[w.id]));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r < 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// ── Share text ────────────────────────────────────────────────────────────────
const EMOJI = { correct: '🟩', present: '🟨', close: '🟧' };
export function tileEmoji(t, { light = false } = {}) {
  if (t.state === 'absent' && t.hint === 'close') return EMOJI.close;
  return EMOJI[t.state] || (light ? '⬜' : '⬛');
}
export function buildShareText({ puzzleNumber: n, evaluations, status, mode = 'daily', hardMode = false, light = false, url = 'https://ryno.tools/japanese/wordle/' }) {
  const label = mode === 'daily' ? `#${n}` : mode === 'easy' ? 'Easy' : 'Practice';
  const score = status === 'won' ? `${evaluations.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
  const head = `Kana Wordle ${label} ${score}${hardMode ? ' (hard)' : ''}`;
  const grid = evaluations.map(row => row.map(t => tileEmoji(t, { light })).join('')).join('\n');
  return `${head}\n${grid}\n${url}`;
}

export const WIN_MESSAGES = ['Genius! 天才!', 'Magnificent! すごい!', 'Impressive! やった!', 'Splendid! いいね!', 'Great! よし!', 'Phew! セーフ!'];
export function winMessage(guessCount) {
  return WIN_MESSAGES[Math.min(Math.max(guessCount, 1), WIN_MESSAGES.length) - 1];
}

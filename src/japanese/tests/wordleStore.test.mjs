// wordleStore.test.mjs — schema defaults, migration, daily reset, persistence round-trip.
// Run: node --test src/japanese/tests/wordleStore.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS, SCHEMA_VERSION, migrate, createStore, ensureDaily, recordWord, markWordSeen, pushRecent, STORAGE_KEY,
} from '../games/wordleStore.js';

function mockStorage() {
  const m = {};
  return {
    getItem: k => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    removeItem: k => { delete m[k]; },
    _m: m,
  };
}

test('migrate: undefined / garbage / v0 → defaults with fields preserved', () => {
  assert.deepEqual(migrate(undefined), DEFAULTS());
  assert.deepEqual(migrate('nope'), DEFAULTS());
  const m = migrate({ v: 0, stats: { played: 3 }, settings: { hideClue: true } });
  assert.equal(m.v, SCHEMA_VERSION);
  assert.equal(m.stats.played, 3);
  assert.equal(m.stats.wins, 0);
  assert.equal(m.settings.hideClue, true);
  assert.equal(m.settings.learnerHints, true);
  const bad = migrate({ v: 1, stats: { distribution: [1, 2] } });
  assert.deepEqual(bad.stats.distribution, [0, 0, 0, 0, 0, 0]);
});

test('store: load defaults, save/round-trip, update, reset', () => {
  const st = mockStorage();
  const store = createStore(st);
  assert.deepEqual(store.load(), DEFAULTS());
  store.update(s => { s.stats.played = 5; return s; });
  assert.equal(JSON.parse(st._m[STORAGE_KEY]).stats.played, 5);
  const fresh = createStore(st);
  assert.equal(fresh.load().stats.played, 5);
  fresh.reset();
  assert.equal(st._m[STORAGE_KEY], undefined);
  assert.deepEqual(fresh.load(), DEFAULTS());
});

test('store: corrupt JSON falls back to defaults', () => {
  const st = mockStorage();
  st.setItem(STORAGE_KEY, '{not json');
  assert.deepEqual(createStore(st).load(), DEFAULTS());
});

test('ensureDaily resets only when the day or answer changes', () => {
  const s = DEFAULTS();
  s.daily = { ...s.daily, dayIndex: 3, answerId: 'x', guesses: ['あいうえ'], status: 'playing' };
  assert.equal(ensureDaily(s, 3, 'x'), s);
  const n = ensureDaily(s, 4, 'y');
  assert.deepEqual(n.daily, { ...DEFAULTS().daily, dayIndex: 4, answerId: 'y' });
  assert.equal(n.stats, s.stats);
});

test('recordWord / markWordSeen / pushRecent', () => {
  let w = recordWord({}, 'a', { won: true, dayNumber: 10, mode: 'daily' });
  w = recordWord(w, 'a', { won: false, dayNumber: 11, mode: 'practice' });
  assert.deepEqual(w.a, { seen: 2, won: 1, lost: 1, lastSeen: 11, lastMode: 'practice' });
  w = markWordSeen(w, 'b', 12);
  assert.deepEqual(w.b, { seen: 1, won: 0, lost: 0, lastSeen: 12, lastMode: null });
  assert.deepEqual(pushRecent(['a', 'b'], 'c', 2), ['c', 'a']);
  assert.deepEqual(pushRecent(['a', 'b'], 'b'), ['b', 'a']);
});

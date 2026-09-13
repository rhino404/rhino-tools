// wordleStore.js — localStorage persistence for Kana Wordle (key 'jp-wordle').
// Storage is injectable so the module is testable in node. Never imports the DOM.

export const STORAGE_KEY = 'jp-wordle';
export const SCHEMA_VERSION = 1;

export const DEFAULTS = () => ({
  v: SCHEMA_VERSION,
  settings: { hideClue: false, learnerHints: true, highContrast: false },
  daily:    { dayIndex: -1, answerId: null, guesses: [], status: 'idle', startedAt: null, finishedAt: null },
  stats:    { played: 0, wins: 0, currentStreak: 0, maxStreak: 0, lastPlayedDay: -1, lastWinDay: -1, distribution: [0, 0, 0, 0, 0, 0], failed: 0 },
  words:    {},          // id → { seen, won, lost, lastSeen, lastMode }
  practice: { played: 0, wins: 0, recent: [] },
  ui:       { seenHowTo: false },
});

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function deepMerge(base, over) {
  if (!isObj(over)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = isObj(base[k]) && isObj(v) ? deepMerge(base[k], v) : v;
  }
  return out;
}

// Bring any stored blob up to the current schema. Unknown/old → merged over DEFAULTS.
export function migrate(raw) {
  const base = DEFAULTS();
  if (!isObj(raw)) return base;
  const state = deepMerge(base, raw);
  switch (raw.v) {
    case undefined:
    case 0:
      // v0 → v1: nothing to rename yet; deepMerge fills new fields
      // falls through
    case 1:
      break;
    default:
      break;
  }
  if (!Array.isArray(state.stats.distribution) || state.stats.distribution.length !== 6) {
    state.stats.distribution = [0, 0, 0, 0, 0, 0];
  }
  state.v = SCHEMA_VERSION;
  return state;
}

export function createStore(storage = globalThis.localStorage, key = STORAGE_KEY) {
  let cache = null;
  function read() {
    try { return migrate(JSON.parse(storage?.getItem(key) ?? 'null')); }
    catch { return DEFAULTS(); }
  }
  return {
    load() { if (!cache) cache = read(); return cache; },
    save(state) {
      cache = state;
      try { storage?.setItem(key, JSON.stringify(state)); } catch { /* quota / private mode */ }
      return state;
    },
    update(fn) { const next = fn(structuredClone(this.load())); return this.save(next); },
    reset() { cache = DEFAULTS(); try { storage?.removeItem(key); } catch { /* ignore */ } return cache; },
  };
}

// Reset the daily slot when the calendar day changed. Pure.
export function ensureDaily(state, dayIndex, answerId) {
  if (state.daily.dayIndex === dayIndex && state.daily.answerId === answerId) return state;
  return { ...state, daily: { ...DEFAULTS().daily, dayIndex, answerId } };
}

export function recordWord(words, id, { won, dayNumber, mode }) {
  const prev = words[id] || { seen: 0, won: 0, lost: 0, lastSeen: null, lastMode: null };
  return {
    ...words,
    [id]: {
      seen: prev.seen + 1,
      won:  prev.won + (won ? 1 : 0),
      lost: prev.lost + (won ? 0 : 1),
      lastSeen: dayNumber,
      lastMode: mode,
    },
  };
}

export function markWordSeen(words, id, dayNumber) {
  const prev = words[id] || { seen: 0, won: 0, lost: 0, lastSeen: null, lastMode: null };
  return { ...words, [id]: { ...prev, seen: prev.seen + 1, lastSeen: dayNumber } };
}

export function pushRecent(recent, id, cap = 10) {
  const next = [id, ...recent.filter(x => x !== id)];
  return next.slice(0, cap);
}

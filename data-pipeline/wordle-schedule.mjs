#!/usr/bin/env node
// wordle-schedule.mjs — append-only daily schedule for src/japanese/data/wordle-words.json.
//
//   node data-pipeline/wordle-schedule.mjs           append every unscheduled 4-kana word
//   node data-pipeline/wordle-schedule.mjs --check   exit 1 if schedule is stale/invalid (CI gate)
//   node data-pipeline/wordle-schedule.mjs --prune <id> [--with <id>]
//                                                    replace a scheduled id in place (rare, manual)
//
// Rules: existing entries are NEVER reordered or removed by the append path, so past
// puzzles never change. New ids are shuffled with a seeded PRNG (seed derived from the
// current schedule length) so repeated runs are deterministic.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = join(here, '../src/japanese/data/wordle-words.json');
const SEED_CONSTANT = 0x5eed;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seededShuffle(arr, seed) {
  const rng = mulberry32(seed);
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function load() { return JSON.parse(readFileSync(FILE, 'utf8')); }
function save(data) { writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n'); }

function problems(data) {
  const byId = new Map(data.words.map(w => [w.id, w]));
  const out = [];
  const seen = new Set();
  for (const id of data.schedule) {
    if (seen.has(id)) out.push(`duplicate scheduled id: ${id}`);
    seen.add(id);
    const w = byId.get(id);
    if (!w) out.push(`scheduled id missing from words: ${id}`);
    else if (w.length !== 4) out.push(`scheduled id is not 4 kana: ${id}`);
  }
  const unscheduled = data.words.filter(w => w.length === 4 && !seen.has(w.id));
  if (unscheduled.length) out.push(`${unscheduled.length} four-kana word(s) not scheduled: ${unscheduled.slice(0, 5).map(w => w.id).join(', ')}${unscheduled.length > 5 ? ', …' : ''}`);
  return out;
}

const args = process.argv.slice(2);
const data = load();

if (args.includes('--check')) {
  const p = problems(data);
  if (p.length) {
    console.error('✗ wordle schedule is stale or invalid:');
    for (const line of p) console.error('  - ' + line);
    console.error('  fix: node data-pipeline/wordle-schedule.mjs');
    process.exit(1);
  }
  console.log(`✓ wordle schedule OK (${data.schedule.length} scheduled, ${data.words.length} words)`);
  process.exit(0);
}

if (args.includes('--prune')) {
  const id = args[args.indexOf('--prune') + 1];
  const withIdx = args.indexOf('--with');
  const idx = data.schedule.indexOf(id);
  if (idx < 0) { console.error(`✗ ${id} is not scheduled`); process.exit(1); }
  const scheduled = new Set(data.schedule);
  const candidates = data.words.filter(w => w.length === 4 && !scheduled.has(w.id));
  const sub = withIdx >= 0 ? candidates.find(w => w.id === args[withIdx + 1]) : candidates[0];
  if (!sub) { console.error('✗ no unscheduled substitute available'); process.exit(1); }
  data.schedule[idx] = sub.id;
  save(data);
  console.log(`✓ replaced ${id} at index ${idx} with ${sub.id}`);
  process.exit(0);
}

const scheduled = new Set(data.schedule);
const fresh = data.words.filter(w => w.length === 4 && !scheduled.has(w.id)).map(w => w.id);
if (!fresh.length) { console.log('✓ nothing to schedule'); process.exit(0); }
const appended = seededShuffle(fresh, data.schedule.length + SEED_CONSTANT);
data.schedule.push(...appended);
save(data);
console.log(`✓ appended ${appended.length} word(s); schedule now ${data.schedule.length} days`);

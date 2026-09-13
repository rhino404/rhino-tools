// wordle.js — DOM controller for Kana Wordle (/japanese/wordle/).
// All rules live in ../games/{kana,wordleEngine,wordleStore}.js (pure, node-tested).
// This file only wires them to the page: input, rendering, animation, modals, share, TTS, analytics.

import {
  tokenize, flush, cycleVariant, variantsOf, KEYBOARD_COLUMNS, splitKana, kanaInfo,
} from '../games/kana.js';
import {
  createWordleGame, evaluateGuess, dayIndexFor, puzzleNumber, msUntilLocalMidnight, answerIdForDay, localDayNumber,
  recordDailyResult, effectiveStreak, winRate, pickPracticeWord, buildShareText, winMessage, MAX_GUESSES,
} from '../games/wordleEngine.js';
import { createStore, ensureDaily, recordWord, markWordSeen, pushRecent } from '../games/wordleStore.js';
import { createComplexModal, showStatusModal } from '../../ui/modal.js';

const WORDS_URL = '/japanese/data/wordle-words.json?v=20260913';   // bump when the list changes
const SHARE_URL = 'https://ryno.tools/japanese/wordle/';

// ── Analytics (consent-gated by chrome.js; gtag may be absent) ────────────────
function track(name, params = {}) {
  if (typeof gtag === 'function') gtag('event', name, { event_category: 'kana_wordle', ...params });
}

// ── State ─────────────────────────────────────────────────────────────────────
const store = createStore();
let DATA = null;                 // { epoch, words, schedule }
let WORD_BY_ID = new Map();
let WORD_BY_KANA = new Map();
let game = null;                 // createWordleGame()
let word = null;                 // current answer word object
let mode = 'daily';              // 'daily' | 'practice' | 'easy'
let tiles = [];                  // committed kana in the active row
let pending = '';                // unconverted romaji
let revealing = false;
let midnightTimer = null;
let countdownTimer = null;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const $ = (id) => document.getElementById(id);
const el = {
  page: document.querySelector('.wd-page'), chip: $('wd-chip'), clue: $('wd-clue'), clueEyebrow: $('wd-clue-eyebrow'),
  bonus: $('wd-bonus'), grid: $('wd-grid'), input: $('wd-input'), live: $('wd-live'), kb: $('wd-kb'), banner: $('wd-banner'),
};

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function announce(text) { el.live.textContent = ''; requestAnimationFrame(() => { el.live.textContent = text; }); }
function todayIndex() { return dayIndexFor(DATA.epoch); }
function settings() { return store.load().settings; }
function modalOpen() { return !!document.querySelector('.modal-overlay'); }

// ── Boot ──────────────────────────────────────────────────────────────────────
async function init() {
  try {
    const res = await fetch(WORDS_URL);
    DATA = await res.json();
  } catch (err) {
    el.clue.textContent = 'Could not load the word list. Check your connection and refresh.';
    console.error('[wordle] load failed', err);
    return;
  }
  for (const w of DATA.words) { WORD_BY_ID.set(w.id, w); WORD_BY_KANA.set(w.word, w); }

  applySettingsToDom();
  renderKeyboard();
  bindControls();
  startDaily();
  scheduleMidnight();

  if (!store.load().ui.seenHowTo) {
    openHelp();
    store.update(s => { s.ui.seenHowTo = true; return s; });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkRollover(); });
  window.addEventListener('focus', checkRollover);
}

// ── Modes ─────────────────────────────────────────────────────────────────────
function startDaily() {
  mode = 'daily';
  const dayIndex = todayIndex();
  const answerId = answerIdForDay(dayIndex, DATA.schedule);
  store.update(s => ensureDaily(s, dayIndex, answerId));
  const s = store.load();
  word = WORD_BY_ID.get(answerId);
  game = createWordleGame({ answer: word.word, answerId, mode, guesses: s.daily.guesses });
  if (s.daily.status === 'idle') {
    store.update(st => { st.daily.status = 'playing'; st.daily.startedAt = Date.now(); return st; });
    track('kw_start', { mode, puzzle: puzzleNumber(dayIndex) });
  }
  resetRow();
  renderAll();
  if (game.status !== 'playing') setTimeout(() => openResult(), 300);
}

function startPractice(easy = false, { onlyMissed = false } = {}) {
  mode = easy ? 'easy' : 'practice';
  const s = store.load();
  const dailyId = answerIdForDay(todayIndex(), DATA.schedule);
  word = pickPracticeWord(DATA.words, s.words, { exclude: [dailyId], recent: s.practice.recent, length: easy ? 3 : 4, onlyMissed });
  if (!word) { showStatusModal('No practice words available yet.'); return; }
  store.update(st => { st.practice.recent = pushRecent(st.practice.recent, word.id); return st; });
  game = createWordleGame({ answer: word.word, answerId: word.id, mode });
  track('kw_practice_start', { easy });
  resetRow();
  renderAll();
}

function switchMode(next) {
  if (revealing) return;
  if (next === mode && mode === 'daily') return;
  if (next === 'daily') startDaily();
  else startPractice(next === 'easy');
}

function checkRollover() {
  if (!DATA || mode !== 'daily') return;
  if (todayIndex() !== store.load().daily.dayIndex) startDaily();
}
function scheduleMidnight() {
  clearTimeout(midnightTimer);
  midnightTimer = setTimeout(() => {
    showBanner('A new puzzle is ready!', 'Play', () => { hideBanner(); startDaily(); });
    scheduleMidnight();
  }, msUntilLocalMidnight() + 1000);
}
function showBanner(text, btnText, onClick) {
  el.banner.innerHTML = `<span>${esc(text)}</span><button type="button">${esc(btnText)}</button>`;
  el.banner.querySelector('button').addEventListener('click', onClick);
  el.banner.hidden = false;
}
function hideBanner() { el.banner.hidden = true; el.banner.innerHTML = ''; }

// ── Rendering ─────────────────────────────────────────────────────────────────
function renderAll() {
  renderChip();
  renderClue();
  renderGrid();
  renderInput();
  renderKeyStates();
  document.querySelectorAll('.wd-mode-btn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
}

function renderChip() {
  el.chip.textContent = mode === 'daily' ? `#${puzzleNumber(todayIndex())} · Daily` : mode === 'easy' ? 'Easy · 3 kana' : 'Practice';
}

function renderClue() {
  const hide = settings().hideClue && game.status === 'playing';
  el.clueEyebrow.textContent = hide ? 'Hard mode' : 'Clue';
  el.clue.textContent = hide ? 'Clue hidden until the game ends.' : word.clue;
  el.clue.classList.toggle('wd-clue-hidden', hide);
  el.bonus.hidden = true;
}

function renderGrid() {
  const len = game.length;
  el.grid.style.setProperty('--wd-cols', len);
  el.grid.innerHTML = '';
  const evals = game.evaluations;
  for (let r = 0; r < MAX_GUESSES; r++) {
    const row = document.createElement('div');
    row.className = 'wd-row'; row.setAttribute('role', 'row');
    row.style.gridTemplateColumns = `repeat(${len}, var(--wd-tile))`;
    for (let c = 0; c < len; c++) {
      const t = document.createElement('div');
      t.className = 'wd-tile'; t.setAttribute('role', 'gridcell'); t.setAttribute('lang', 'ja');
      if (evals[r]) applyTile(t, evals[r][c], r, c);
      else if (r === game.row) {
        const k = tiles[c] || '';
        t.textContent = k; t.dataset.filled = k ? 'true' : 'false';
        t.setAttribute('aria-label', `row ${r + 1} tile ${c + 1}${k ? ': ' + k : ': empty'}`);
      } else t.setAttribute('aria-label', `row ${r + 1} tile ${c + 1}: empty`);
      row.appendChild(t);
    }
    el.grid.appendChild(row);
  }
}

const STATE_WORDS = { correct: 'correct', present: 'in the word, wrong spot', absent: 'not in the word' };
const HINT_WORDS = { close: 'close — same kana, different voicing or size', row: 'same consonant row as the answer', col: 'same vowel column as the answer' };
function tileLabel(t) {
  let s = `${t.kana}, ${STATE_WORDS[t.state]}`;
  if (t.hint && (t.hint === 'close' || settings().learnerHints)) s += `, ${HINT_WORDS[t.hint]}`;
  return s;
}
function applyTile(node, t, r, c) {
  node.textContent = t.kana;
  node.dataset.filled = 'true';
  node.dataset.state = t.state;
  if (t.hint) node.dataset.hint = t.hint; else delete node.dataset.hint;
  node.setAttribute('aria-label', `row ${r + 1} tile ${c + 1}: ${tileLabel(t)}`);
}

function renderInput() {
  if (game.status !== 'playing') { el.input.innerHTML = ''; return; }
  const kana = tiles.join('');
  const r = pending ? tokenize(pending) : null;
  if (!kana && !pending) { el.input.innerHTML = '<span class="wd-input-placeholder">Type romaji or tap kana</span>'; return; }
  el.input.innerHTML = `<span class="wd-input-kana" lang="ja">${esc(kana)}</span>` +
    (pending ? `<span class="wd-pending${r?.invalid ? ' wd-pending--invalid' : ''}">${esc(pending)}</span>` : '');
}

function renderKeyboard() {
  el.kb.innerHTML = '';
  for (let r = 0; r < 5; r++) {
    for (const col of KEYBOARD_COLUMNS) {
      const k = col[r];
      const b = document.createElement('button');
      b.type = 'button';
      if (!k) { b.className = 'wd-key wd-key--spacer'; b.tabIndex = -1; b.setAttribute('aria-hidden', 'true'); }
      else {
        b.className = 'wd-key'; b.dataset.kana = k; b.textContent = k; b.setAttribute('lang', 'ja');
        b.setAttribute('aria-label', `${k} ${kanaInfo(k).romaji}`);
      }
      el.kb.appendChild(b);
    }
  }
  const mk = (cls, label, aria, action) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = `wd-key ${cls}`;
    b.textContent = label; b.setAttribute('aria-label', aria); b.dataset.action = action; el.kb.appendChild(b);
  };
  mk('wd-key--wide wd-key--mod', '゛゜小', 'Toggle voicing or small kana on the last tile', 'mod');
  mk('wd-key--wide', '⌫', 'Backspace', 'back');
  mk('wd-key--enter', 'Enter', 'Submit guess', 'enter');
}

const KEY_RANK = { absent: 1, close: 2, present: 3, correct: 4 };
// Keys show their own kana's state; a corner dot reports the best-known state of any
// voiced/small VARIANT (が, っ …) that has no key of its own — without saying which one.
function renderKeyStates() {
  const ks = game.keyStates;
  el.kb.querySelectorAll('.wd-key[data-kana]').forEach(b => {
    const k = b.dataset.kana;
    const s = ks[k];
    if (s) b.dataset.state = s; else delete b.dataset.state;
    let best = null;
    for (const v of variantsOf(k)) {
      if (v === k || !ks[v]) continue;
      if (!best || KEY_RANK[ks[v]] > KEY_RANK[best]) best = ks[v];
    }
    if (best) b.dataset.variant = best; else delete b.dataset.variant;
    const label = `${k} ${kanaInfo(k).romaji}` + (s ? `, ${s}` : '') + (best ? `, a variant of ${k} is ${best}` : '');
    b.setAttribute('aria-label', label);
  });
}

// ── Input handling ────────────────────────────────────────────────────────────
function resetRow() { tiles = []; pending = ''; }
function updateRow() {
  const rowEl = el.grid.children[game.row];
  if (!rowEl) return;
  [...rowEl.children].forEach((t, i) => {
    const k = tiles[i] || '';
    const was = t.textContent;
    t.textContent = k; t.dataset.filled = k ? 'true' : 'false';
    t.setAttribute('aria-label', `row ${game.row + 1} tile ${i + 1}${k ? ': ' + k : ': empty'}`);
    if (k && k !== was && !reduceMotion) { t.classList.remove('wd-pop'); void t.offsetWidth; t.classList.add('wd-pop'); }
  });
  renderInput();
}

function pushKana(list) {
  for (const k of list) { if (tiles.length < game.length) tiles.push(k); }
}
function shakeRow(message) {
  const rowEl = el.grid.children[game.row];
  if (rowEl) { rowEl.classList.remove('wd-shake'); void rowEl.offsetWidth; rowEl.classList.add('wd-shake'); setTimeout(() => rowEl.classList.remove('wd-shake'), 600); }
  announce(message);
  toast(message);
}

function typeChar(ch) {
  const next = pending + ch;
  const r = tokenize(next);
  if (r.invalid && next.length >= 3) { shakeRow(`"${next}" is not romaji`); return; }
  if (tiles.length + r.kana.length > game.length) { shakeRow(`Only ${game.length} kana`); return; }
  pushKana(r.kana); pending = r.pending;
  updateRow();
}
function tapKana(k) {
  pushKana(flush(pending)); pending = '';
  if (tiles.length >= game.length) { shakeRow(`Only ${game.length} kana`); return; }
  tiles.push(k); updateRow();
}
function backspace() {
  if (pending) pending = pending.slice(0, -1);
  else tiles.pop();
  updateRow();
}
function modifier() {
  if (pending) { pushKana(flush(pending)); pending = ''; }
  if (!tiles.length) return;
  const last = tiles[tiles.length - 1];
  const next = cycleVariant(last);
  if (next === last) { toast(`${last} has no variants`); return; }
  tiles[tiles.length - 1] = next; updateRow();
}
function submit() {
  if (game.status !== 'playing' || revealing) return;
  pushKana(flush(pending));
  if (pending && !flush(pending).length) { shakeRow(`Finish typing "${pending}"`); return; }
  pending = '';
  if (tiles.length !== game.length) { updateRow(); shakeRow(`${game.length} kana needed`); return; }
  const res = game.submit(tiles);
  if (!res.ok) { shakeRow(res.error === 'invalid-kana' ? 'Hiragana only' : `${game.length} kana needed`); return; }
  const guessed = tiles.join('');
  resetRow();
  renderInput();
  if (mode === 'daily') store.update(s => { s.daily.guesses = game.guesses; return s; });
  track('kw_guess', { mode, row: res.row, correct_tiles: res.tiles.filter(t => t.state === 'correct').length });
  reveal(res.row - 1, res.tiles, () => afterReveal(guessed));
}

function reveal(rowIdx, evalRow, done) {
  revealing = true;
  const rowEl = el.grid.children[rowIdx];
  const nodes = [...rowEl.children];
  const step = reduceMotion ? 0 : 250;
  nodes.forEach((n, i) => {
    if (reduceMotion) { applyTile(n, evalRow[i], rowIdx, i); return; }
    n.style.setProperty('--wd-delay', `${i * step}ms`);
    n.classList.add('wd-flip');
    setTimeout(() => applyTile(n, evalRow[i], rowIdx, i), i * step + 250);
  });
  const total = reduceMotion ? 0 : nodes.length * step + 300;
  setTimeout(() => { nodes.forEach(n => n.classList.remove('wd-flip')); revealing = false; done(); }, total);
}

function afterReveal(guessed) {
  renderKeyStates();
  const row = game.evaluations[game.evaluations.length - 1];
  announce(`Guess ${game.row}: ` + row.map(tileLabel).join('; '));

  // real-word bonus (never for the answer itself)
  const real = WORD_BY_KANA.get(guessed);
  if (real && real.id !== game.answerId) {
    el.bonus.innerHTML = `Bonus: <b lang="ja">${esc(real.word)}</b> (${esc(real.reading)}) — ${esc(real.meaning)}`;
    el.bonus.hidden = false;
    store.update(s => { s.words = markWordSeen(s.words, real.id, localDayNumber()); return s; });
  }

  if (game.status === 'playing') return;
  finishGame();
}

function finishGame() {
  const won = game.status === 'won';
  const n = game.guesses.length;
  store.update(s => {
    s.words = recordWord(s.words, game.answerId, { won, dayNumber: localDayNumber(), mode });
    if (mode === 'daily') {
      s.daily.status = game.status; s.daily.finishedAt = Date.now();
      s.stats = recordDailyResult(s.stats, { dayIndex: s.daily.dayIndex, won, guessCount: n });
    } else { s.practice.played += 1; if (won) s.practice.wins += 1; }
    return s;
  });
  track(won ? 'kw_win' : 'kw_loss', { mode, guesses: n, hard: settings().hideClue });
  renderClue();
  if (won && !reduceMotion) {
    const rowEl = el.grid.children[n - 1];
    [...rowEl.children].forEach((t, i) => { t.style.setProperty('--wd-delay', `${i * 100}ms`); t.classList.add('wd-bounce'); });
  }
  announce(won ? `${winMessage(n)} You won in ${n} ${n === 1 ? 'guess' : 'guesses'}. The word was ${word.word}, ${word.reading}, ${word.meaning}.`
              : `Out of guesses. The word was ${word.word}, ${word.reading}, ${word.meaning}.`);
  setTimeout(openResult, 1200);
}

document.addEventListener('keydown', (e) => {
  if (!game || modalOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === '?') { e.preventDefault(); openHelp(); return; }
  if (game.status !== 'playing' || revealing) return;
  if (e.key === 'Enter') { e.preventDefault(); submit(); }
  else if (e.key === 'Backspace') { e.preventDefault(); backspace(); }
  else if (e.key === 'Escape') { pending = ''; updateRow(); }
  else if (/^[a-zA-Z']$/.test(e.key)) { e.preventDefault(); typeChar(e.key.toLowerCase()); }
  else if (kanaInfo(e.key)) { e.preventDefault(); tapKana(e.key); }
});

function bindControls() {
  el.kb.addEventListener('click', (e) => {
    const b = e.target.closest('.wd-key'); if (!b || !game) return;
    if (game.status !== 'playing' || revealing) { if (game.status !== 'playing') openResult(); return; }
    if (b.dataset.kana) tapKana(b.dataset.kana);
    else if (b.dataset.action === 'back') backspace();
    else if (b.dataset.action === 'mod') modifier();
    else if (b.dataset.action === 'enter') submit();
  });
  document.querySelectorAll('.wd-mode-btn').forEach(b => b.addEventListener('click', () => switchMode(b.dataset.mode)));
  $('wd-btn-help').addEventListener('click', openHelp);
  $('wd-btn-stats').addEventListener('click', openStats);
  $('wd-btn-words').addEventListener('click', openWords);
  $('wd-btn-settings').addEventListener('click', openSettings);
}

// ── Toast (page-level; inside modals use inlineToast) ─────────────────────────
function toast(msg) { if (!modalOpen()) showStatusModal(msg, 1200); }
function inlineToast(container, msg) {
  let t = container.querySelector('.wd-toast-inline');
  if (!t) { t = document.createElement('span'); t.className = 'wd-toast-inline'; t.setAttribute('role', 'status'); container.appendChild(t); }
  t.textContent = msg;
  clearTimeout(t._timer); t._timer = setTimeout(() => t.remove(), 1800);
}

// ── Modals ────────────────────────────────────────────────────────────────────
function openModal(title, html, opts = {}) {
  const m = createComplexModal({ title, contentHTML: `<div class="wd-modal">${html}</div>`, ...opts });
  const body = document.getElementById('modal-body');
  return { modal: m, body };
}

function openHelp() {
  const len = game ? game.length : 4;
  const answer = 'がっこう';
  const row = (guess) => `<div class="wd-example-row" role="img" aria-label="Example guess ${guess} against ${answer}">` +
    evaluateGuess([...guess], [...answer]).map(t =>
      `<span class="wd-tile" data-state="${t.state}"${t.hint ? ` data-hint="${t.hint}"` : ''} lang="ja">${t.kana}</span>`).join('') + '</div>';
  openModal('How to play', `
    <p class="wd-help-lead">Guess the <b>${len}-kana</b> Japanese word in <b>6 tries</b>. The English clue is always shown.</p>

    <h3>Type romaji, or tap the kana keyboard</h3>
    <ul class="wd-help-list">
      <li><span class="wd-pair"><kbd class="wd-kbd">ka</kbd> → か</span> <span class="wd-pair"><kbd class="wd-kbd">kya</kbd> → きゃ</span> <span class="wd-pair"><kbd class="wd-kbd">tt</kbd> → っ</span> <span class="wd-pair"><kbd class="wd-kbd">nn</kbd> → ん</span></li>
      <li>Small kana (ゃ ゅ ょ っ) are their own tile.</li>
      <li>The <b>゛゜小</b> key cycles the last tile: か → が, は → ば → ぱ, つ → っ.</li>
    </ul>

    <h3>Reading the tiles <span class="wd-help-answer">answer: <b lang="ja">${answer}</b></span></h3>
    ${row('たっこい')}
    <ul class="wd-help-caption">
      <li><b lang="ja">っ こ</b> green — right kana, right spot.</li>
      <li><b lang="ja">た</b> ↔ — the answer here (が) is in the same <b>vowel column</b>.</li>
      <li><b lang="ja">い</b> ↕ — the answer here (う) is in the same <b>consonant row</b>.</li>
    </ul>
    ${row('かこいん')}
    <ul class="wd-help-caption">
      <li><b lang="ja">か</b> ≈ — right base kana, wrong voicing or size: the answer is が.</li>
      <li><b lang="ja">こ</b> yellow — in the word, but not in this spot.</li>
      <li><b lang="ja">い ん</b> gray — not in the word.</li>
    </ul>
    <p class="wd-help-caption-note">A dot on a keyboard key means one of its variants (が, っ …) has a known state.</p>

    <p class="wd-help-foot">New word every midnight · <b>Practice</b> is unlimited · <b>Easy</b> uses 3 kana · hints and the clue can be switched off in Settings.</p>
  `);
}

function statsHtml() {
  const s = store.load();
  const st = s.stats;
  const streak = effectiveStreak(st, todayIndex());
  const max = Math.max(1, ...st.distribution);
  const lastRow = mode === 'daily' && game.status === 'won' ? game.guesses.length : 0;
  const dist = st.distribution.map((n, i) => `
    <div class="wd-dist-row"><span>${i + 1}</span><div class="wd-dist-bar${i + 1 === lastRow ? ' wd-dist-bar--hit' : ''}" style="width:${Math.max(8, Math.round((n / max) * 100))}%">${n}</div></div>`).join('');
  return `
    <div class="wd-stats">
      <div><div class="wd-stat-num">${st.played}</div><div class="wd-stat-label">Played</div></div>
      <div><div class="wd-stat-num">${winRate(st)}</div><div class="wd-stat-label">Win %</div></div>
      <div><div class="wd-stat-num">${streak}</div><div class="wd-stat-label">Current streak</div></div>
      <div><div class="wd-stat-num">${st.maxStreak}</div><div class="wd-stat-label">Max streak</div></div>
    </div>
    <h3>Guess distribution</h3>
    <div class="wd-dist">${dist}</div>
    <p class="wd-countdown">Next puzzle in <b id="wd-countdown">--:--:--</b></p>
    <p class="wd-countdown">Practice: ${s.practice.wins}/${s.practice.played} won</p>
    <div class="wd-actions">
      ${(mode === 'daily' && game.status !== 'playing') || (mode !== 'daily' && game.status !== 'playing') ? '<button class="wd-btn wd-btn--primary" id="wd-share">Share result</button>' : ''}
    </div>`;
}
function startCountdown() {
  clearInterval(countdownTimer);
  const tick = () => {
    const n = document.getElementById('wd-countdown'); if (!n) { clearInterval(countdownTimer); return; }
    const ms = msUntilLocalMidnight();
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
    n.textContent = [h, m, s].map(x => String(x).padStart(2, '0')).join(':');
  };
  tick(); countdownTimer = setInterval(tick, 1000);
}
function openStats() {
  const { body } = openModal('Statistics', statsHtml(), { onClose: () => clearInterval(countdownTimer) });
  startCountdown();
  body.querySelector('#wd-share')?.addEventListener('click', () => share(body));
}

async function share(container) {
  const text = buildShareText({
    puzzleNumber: puzzleNumber(todayIndex()), evaluations: game.evaluations, status: game.status,
    mode, hardMode: settings().hideClue, light: document.body.classList.contains('light-mode'), url: SHARE_URL,
  });
  let method = 'clipboard';
  try {
    if (navigator.share && (!navigator.canShare || navigator.canShare({ text }))) { method = 'share'; await navigator.share({ text }); }
    else { await navigator.clipboard.writeText(text); inlineToast(container, 'Copied to clipboard!'); }
    track('kw_share', { method });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    try { await navigator.clipboard.writeText(text); inlineToast(container, 'Copied to clipboard!'); track('kw_share', { method: 'clipboard' }); }
    catch { inlineToast(container, 'Could not copy — select and copy manually:'); const pre = document.createElement('pre'); pre.textContent = text; container.appendChild(pre); }
  }
}

function wordCardHtml(w, { won, guesses, stats }) {
  const missed = stats && stats.lost > stats.won;
  return `
    <div class="wd-card">
      <div class="wd-card-result">${won ? esc(winMessage(guesses)) : 'Out of guesses — the word was:'}</div>
      <div class="wd-card-kana" lang="ja">${esc(w.word)}</div>
      ${w.kanji ? `<div class="wd-card-kanji" lang="ja">${esc(w.kanji)}</div>` : ''}
      <div class="wd-card-romaji">${esc(w.reading)}</div>
      <div class="wd-card-meaning">${esc(w.meaning)}</div>
      <div class="wd-card-meta"><span class="wd-chip">${esc(w.pos)}</span><span class="wd-chip">JLPT ${esc(w.jlpt)}</span></div>
      <div class="wd-listen"><button class="wd-btn" id="wd-tts" type="button">🔊 Listen</button> <span id="wd-tts-note" class="wd-card-note"></span></div>
      <div class="wd-card-example"><div class="ja" lang="ja">${esc(w.example.ja)}</div><div class="en">${esc(w.example.en)}</div></div>
      ${stats ? `<p class="wd-card-note">Seen ${stats.seen}× · won ${stats.won} · missed ${stats.lost}${missed ? ' — you\'ll see this one again in Practice.' : ''}</p>` : ''}
    </div>`;
}

function openResult() {
  if (!game || game.status === 'playing') return;
  const won = game.status === 'won';
  const s = store.load();
  const html = wordCardHtml(word, { won, guesses: game.guesses.length, stats: s.words[game.answerId] }) + `
    <div class="wd-actions">
      <button class="wd-btn wd-btn--primary" id="wd-share">Share</button>
      ${mode === 'daily' ? '<button class="wd-btn" id="wd-next">Practice more →</button>' : '<button class="wd-btn" id="wd-next">Next word →</button>'}
      ${mode === 'daily' ? '<button class="wd-btn" id="wd-stats-btn">Stats</button>' : ''}
    </div>`;
  const { modal, body } = openModal(won ? 'You got it!' : 'So close', html);
  bindTts(body, word);
  body.querySelector('#wd-share').addEventListener('click', () => share(body));
  body.querySelector('#wd-next').addEventListener('click', () => { modal.close(); setTimeout(() => startPractice(mode === 'easy'), 320); });
  body.querySelector('#wd-stats-btn')?.addEventListener('click', () => { modal.close(); setTimeout(openStats, 320); });
}

// ── TTS ───────────────────────────────────────────────────────────────────────
let _voice;
function jaVoice() {
  if (_voice !== undefined) return _voice;
  const vs = window.speechSynthesis?.getVoices?.() || [];
  _voice = vs.find(v => /^ja/i.test(v.lang)) || null;
  return _voice;
}
window.speechSynthesis?.addEventListener?.('voiceschanged', () => { _voice = undefined; });
function speakJa(text) {
  if (!('speechSynthesis' in window)) return 'unsupported';
  const v = jaVoice();
  if (!v) return 'no-voice';
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP'; u.voice = v; u.rate = 0.9;
  speechSynthesis.speak(u);
  return 'ok';
}
function bindTts(container, w) {
  const btn = container.querySelector('#wd-tts'); const note = container.querySelector('#wd-tts-note');
  if (!btn) return;
  if (!('speechSynthesis' in window)) { btn.hidden = true; return; }
  btn.addEventListener('click', () => {
    const r = speakJa(w.word);
    if (r === 'no-voice') note.textContent = 'No Japanese voice is installed on this device.';
    track('kw_tts', { result: r });
  });
}

// ── Settings ──────────────────────────────────────────────────────────────────
function applySettingsToDom() {
  const s = settings();
  el.page.dataset.learnerHints = String(s.learnerHints);
  document.body.classList.toggle('wd-hc', !!s.highContrast);
}
function openSettings() {
  const s = settings();
  const row = (key, label, desc) => `
    <label class="wd-toggle"><span class="wd-toggle-label"><b>${label}</b><span>${desc}</span></span>
    <input type="checkbox" data-setting="${key}" ${s[key] ? 'checked' : ''}></label>`;
  const { modal, body } = openModal('Settings', `
    ${row('learnerHints', 'Learner hints', 'Show ↕ same-row and ↔ same-column marks on gray tiles.')}
    ${row('hideClue', 'Hide clue (hard mode)', 'No English meaning until the game ends. Marked in your share.')}
    ${row('highContrast', 'High contrast', 'Orange / blue tiles for colour-blind friendly play.')}
    <div class="wd-actions"><button class="wd-btn wd-danger" id="wd-reset">Reset all game data</button></div>
    <p class="wd-card-note">Stats, streaks and words are stored only in this browser.</p>`);
  body.querySelectorAll('input[data-setting]').forEach(inp => inp.addEventListener('change', () => {
    store.update(st => { st.settings[inp.dataset.setting] = inp.checked; return st; });
    track('kw_settings', { setting: inp.dataset.setting, value: inp.checked });
    applySettingsToDom(); renderClue(); renderGrid();
  }));
  body.querySelector('#wd-reset').addEventListener('click', () => {
    if (!confirm('Delete all Kana Wordle stats, streaks and word history on this device?')) return;
    store.reset(); modal.close(); applySettingsToDom(); setTimeout(startDaily, 320);
  });
}

// ── My words ──────────────────────────────────────────────────────────────────
function openWords() {
  const s = store.load();
  const rows = Object.entries(s.words).map(([id, st]) => ({ w: WORD_BY_ID.get(id), st })).filter(x => x.w)
    .sort((a, b) => ((b.st.lost > b.st.won) - (a.st.lost > a.st.won)) || (b.st.lastSeen - a.st.lastSeen));
  const missedCount = rows.filter(x => x.st.lost > x.st.won).length;
  const list = rows.length ? rows.map(({ w, st }) => `
    <div class="wd-word-row">
      <span class="kana" lang="ja">${esc(w.word)}</span>
      <span><div>${esc(w.reading)} · ${esc(w.meaning)}</div></span>
      <span class="wl ${st.lost > st.won ? 'wl--lost' : st.won ? 'wl--won' : ''}">${st.won}W ${st.lost}L</span>
      <button type="button" data-say="${esc(w.word)}" aria-label="Listen to ${esc(w.reading)}">🔊</button>
    </div>`).join('') : '<p class="wd-empty">Play a round — every word you meet is saved here.</p>';
  const { modal, body } = openModal('My words', `
    <p class="wd-card-note">${rows.length} ${rows.length === 1 ? 'word' : 'words'} met · ${missedCount} to review</p>
    <div class="wd-words">${list}</div>
    <div class="wd-actions">
      ${missedCount ? '<button class="wd-btn wd-btn--primary" id="wd-practice-missed">Practice missed words</button>' : ''}
      ${rows.length ? '<button class="wd-btn" id="wd-export">Copy as TSV</button>' : ''}
    </div>`);
  body.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-say]'); if (b) { const r = speakJa(b.dataset.say); if (r !== 'ok') inlineToast(body, r === 'no-voice' ? 'No Japanese voice installed' : 'Speech not supported'); }
  });
  body.querySelector('#wd-practice-missed')?.addEventListener('click', () => { modal.close(); setTimeout(() => startPractice(false, { onlyMissed: true }), 320); });
  body.querySelector('#wd-export')?.addEventListener('click', async () => {
    const tsv = ['kana\tromaji\tmeaning\twon\tlost', ...rows.map(({ w, st }) => `${w.word}\t${w.reading}\t${w.meaning}\t${st.won}\t${st.lost}`)].join('\n');
    try { await navigator.clipboard.writeText(tsv); inlineToast(body, 'Copied!'); } catch { inlineToast(body, 'Copy failed'); }
  });
}

init();

// Daily Sudoku — the play screen (DOM). Rendered inside the full-screen sheet in index.html.
// State lives in game.js; puzzles come from library.js; saves are device-local only
// (key SAVE_KEY) and never touch the Dragon Finder daily, race, leaderboard or streak.

import { newGame, setValue, toggleNote, erase, undo, wrongCells, notesOf, digitCounts, serialize, restore } from './game.js';
import { TIER_LABELS } from './check.js';
import { DIGIT_SYMBOLS, symbolHtml, symbolSay } from './symbols.js';

export const SAVE_KEY = 'stinky-sudoku-v1';
export const TESTING_KEY = 'stinky-sudoku-testing';

const fmt = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function readSaves(storage) { try { const v = JSON.parse(storage.get(SAVE_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } }

/** Keeps only the last 40 dates of saves so the key stays small. */
export function pruneSaves(saves, keep = 40) {
  const dates = Object.keys(saves).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const out = {}; for (const d of dates.slice(-keep)) out[d] = saves[d]; return out;
}

/**
 * Which digit a keydown means, or null. Shift+digit = note. A real keyboard sends the shifted character
 * for Shift+digit ('#' for Shift+3 on US layouts), so the digit is read from e.code (Digit3 / Numpad3)
 * whenever e.key itself is not 1-9. Cmd/Ctrl/Alt combinations are left to the browser.
 */
export function keyDigit(e) {
  if (!e || e.metaKey || e.ctrlKey || e.altKey) return null;
  const fromCode = /^(?:Digit|Numpad)([1-9])$/.exec(e.code || '');
  const d = /^[1-9]$/.test(e.key) ? Number(e.key) : fromCode ? Number(fromCode[1]) : 0;
  return d ? { d, note: !!e.shiftKey } : null;
}

/** `symbols`: how digits 1-9 are drawn (see symbols.js). Default: plain numbers. Logic never sees it. */
export function createSudokuView({ root, lib, storage, today, toast = () => {}, sound = () => {}, haptic = () => {}, symbols = DIGIT_SYMBOLS }) {
  let day = null, game = null, tier = null, sel = -1, notesMode = false, seconds = 0, timer = 0, dead = false;

  const save = () => {
    if (!day || !game) return;
    const all = readSaves(storage);
    all[day.date] = all[day.date] || {};
    all[day.date][tier] = serialize(game, seconds);
    storage.set(SAVE_KEY, JSON.stringify(pruneSaves(all)));
  };
  const tick = () => { if (game && !game.done && !document.hidden) { seconds += 1; const t = root.querySelector('#sdkTime'); if (t) t.textContent = fmt(seconds); if (seconds % 10 === 0) save(); } };

  function open(t) {
    if (game) save();
    const p = day.puzzles.find(x => x.tier === t) || day.puzzles[0];
    tier = p.tier; game = newGame(p); sel = -1; notesMode = false;
    const saved = (readSaves(storage)[day.date] || {})[tier];
    seconds = restore(game, saved);
    draw();
  }

  function draw() {
    if (dead) return;
    if (!day) { root.innerHTML = '<p class="center">Loading today’s Sudoku…</p>'; return; }
    if (day.status !== 'ok') {
      root.innerHTML = `<div class="modal-icon">🔢</div><h2>No Sudoku today</h2><p>Today’s puzzles aren’t available on this device yet. Your Dragon Finder daily is unaffected.</p><p class="note">${esc(day.reason || '')}</p><button class="primary full" data-action="close">Back to dragons</button>`;
      return;
    }
    const saves = readSaves(storage)[day.date] || {};
    const wrong = new Set(wrongCells(game)), counts = digitCounts(game), selVal = sel >= 0 ? game.values[sel] : 0;
    const selR = Math.floor(sel / 9), selC = sel % 9, selB = sel >= 0 ? Math.floor(selR / 3) * 3 + Math.floor(selC / 3) : -1;
    let cells = '';
    for (let i = 0; i < 81; i++) {
      const r = Math.floor(i / 9), c = i % 9, b = Math.floor(r / 3) * 3 + Math.floor(c / 3), v = game.values[i];
      const cls = ['sdk-cell', game.given[i] ? 'given' : '', i === sel ? 'sel' : '', sel >= 0 && i !== sel && (r === selR || c === selC || b === selB) ? 'peer' : '',
        selVal && v === selVal && i !== sel ? 'same' : '', wrong.has(i) ? 'wrong' : '', c % 3 === 2 && c < 8 ? 'bx' : '', r % 3 === 2 && r < 8 ? 'by' : ''].filter(Boolean).join(' ');
      const notes = !v && game.notes[i] ? `<span class="sdk-notes">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => `<i>${game.notes[i] & (1 << d) ? symbolHtml(symbols, d) : ''}</i>`).join('')}</span>` : '';
      const label = `Row ${r + 1}, column ${c + 1}, ${v ? (game.given[i] ? 'given ' : '') + symbolSay(symbols, v) + (wrong.has(i) ? ', wrong' : '') : notesOf(game, i).length ? 'notes ' + notesOf(game, i).map(d => symbolSay(symbols, d)).join(' ') : 'empty'}`;
      // role="row" wrappers (display:contents keeps the 9-column grid) so screen readers can move row by row.
      if (c === 0) cells += `<div class="sdk-row" role="row" aria-rowindex="${r + 1}">`;
      cells += `<button type="button" class="${cls}" data-sdk-cell="${i}" role="gridcell" aria-colindex="${c + 1}" aria-label="${esc(label)}">${v ? symbolHtml(symbols, v) : notes}</button>`;
      if (c === 8) cells += '</div>';
    }
    const tabs = day.puzzles.map(p => {
      const s = saves[p.tier], mark = s && s.done ? ' ✓' : '';
      return `<button type="button" class="sdk-tab${p.tier === tier ? ' on' : ''}" data-sdk-tier="${p.tier}" aria-pressed="${p.tier === tier}">${TIER_LABELS[p.tier]}${mark}</button>`;
    }).join('');
    const pad = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => `<button type="button" class="sdk-key${counts[d] >= 9 ? ' full' : ''}" data-sdk-digit="${d}" aria-label="${notesMode ? 'Note' : 'Enter'} ${esc(symbolSay(symbols, d))}">${symbolHtml(symbols, d)}</button>`).join('');
    const dateLabel = new Date(day.date + 'T12:00:00Z').toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
    root.innerHTML = `<button class="close" data-action="close" aria-label="Close">×</button>
      <div class="sdk-head"><h2>Daily Sudoku <small>${esc(dateLabel)} · testing</small></h2></div>
      <div class="sdk-tabs" role="group" aria-label="Difficulty">${tabs}</div>
      <div class="sdk-stats"><span>⏱ <b id="sdkTime">${fmt(seconds)}</b></span><span>Mistakes <b>${game.mistakes}</b></span></div>
      <div class="sdk-board" role="grid" aria-label="Sudoku grid" aria-rowcount="9" aria-colcount="9">${cells}</div>
      ${game.done ? `<div class="sdk-done" role="status">🐉 Solved in ${fmt(seconds)}${game.mistakes ? ' · ' + game.mistakes + ' mistake' + (game.mistakes > 1 ? 's' : '') : ' · no mistakes'}!</div>` : ''}
      <div class="sdk-tools"><button type="button" class="tool" data-sdk-tool="undo"${game.history.length && !game.done ? '' : ' disabled'}>↶<span>Undo</span></button><button type="button" class="tool" data-sdk-tool="erase"${game.done ? ' disabled' : ''}>⌫<span>Erase</span></button><button type="button" class="tool${notesMode ? ' on' : ''}" data-sdk-tool="notes" aria-pressed="${notesMode}"${game.done ? ' disabled' : ''}>✎<span>Notes ${notesMode ? 'on' : 'off'}</span></button></div>
      <div class="sdk-pad">${pad}</div>
      <p class="note center">Classic Sudoku: 1-9 once in every row, column and box. Wrong entries turn red. Times stay on this device.</p>`;
  }

  function act(fn) { if (fn()) { haptic('selection'); sound('tap'); save(); if (game.done) { haptic('success'); sound('win'); toast('Sudoku solved!'); } draw(); } }
  function digit(d) { if (sel < 0 || !game) return; if (notesMode) act(() => toggleNote(game, sel, d)); else { const was = game.mistakes; act(() => setValue(game, sel, d)); if (game.mistakes > was) haptic('error'); } }

  function onClick(e) {
    const t = e.target.closest('[data-sdk-cell],[data-sdk-tier],[data-sdk-digit],[data-sdk-tool]');
    if (!t || !game) return;
    e.stopPropagation();
    if (t.dataset.sdkCell !== undefined) { sel = Number(t.dataset.sdkCell); draw(); const el = root.querySelector(`[data-sdk-cell="${sel}"]`); if (el) el.focus(); }
    else if (t.dataset.sdkTier) { if (t.dataset.sdkTier !== tier) open(t.dataset.sdkTier); }
    else if (t.dataset.sdkDigit) digit(Number(t.dataset.sdkDigit));
    else if (t.dataset.sdkTool === 'undo') act(() => undo(game));
    else if (t.dataset.sdkTool === 'erase') { if (sel >= 0) act(() => erase(game, sel)); }
    else if (t.dataset.sdkTool === 'notes') { notesMode = !notesMode; draw(); }
  }

  /** Keyboard: digits enter (Shift = note), arrows move, Backspace/Delete erase, N toggles notes, Z undoes. Returns true when handled. */
  function key(e) {
    if (!game || game.done && !/^Arrow/.test(e.key)) return false;
    const kd = keyDigit(e);
    if (kd) { if (kd.note) { const n = notesMode; notesMode = true; digit(kd.d); notesMode = n; draw(); } else digit(kd.d); return true; }
    const move = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move) { if (sel < 0) sel = 0; else { const r = Math.floor(sel / 9), c = sel % 9; const nr = (r + (move === -9 ? -1 : move === 9 ? 1 : 0) + 9) % 9, nc = (c + (move === -1 ? -1 : move === 1 ? 1 : 0) + 9) % 9; sel = nr * 9 + nc; } draw(); const el = root.querySelector(`[data-sdk-cell="${sel}"]`); if (el) el.focus(); return true; }
    if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') { if (sel >= 0) act(() => erase(game, sel)); return true; }
    if (e.key === 'n' || e.key === 'N') { notesMode = !notesMode; draw(); return true; }
    if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey || !e.shiftKey)) { act(() => undo(game)); return true; }
    return false;
  }

  root.addEventListener('click', onClick, true);
  timer = setInterval(tick, 1000);
  draw();
  lib.forDate(today).then(r => {
    if (dead) return;
    day = r;
    if (r.status === 'ok') {
      const saves = readSaves(storage)[r.date] || {};
      const firstOpen = r.puzzles.find(p => !(saves[p.tier] && saves[p.tier].done)) || r.puzzles[0];
      open(firstOpen.tier);
    } else draw();
  }).catch(() => { if (!dead) { day = { status: 'none', reason: 'load failed' }; draw(); } });

  return {
    key,
    destroy() { if (dead) return; save(); dead = true; clearInterval(timer); root.removeEventListener('click', onClick, true); },
  };
}

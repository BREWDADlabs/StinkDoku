// Daily Sudoku — board state (pure, unit-tested). No DOM.
//
// values[i]: 0 empty or 1-9. notes[i]: bitmask, bit d (1<<d) = pencil mark d.
// Givens are locked. Error checking compares an entry with solution81.

export function newGame(puzzle) {
  const givens = Array.from(puzzle.givens81, Number);
  return {
    id: puzzle.id,
    solution: Array.from(puzzle.solution81, Number),
    given: givens.map(d => d > 0),
    values: givens.slice(),
    notes: Array(81).fill(0),
    history: [],
    mistakes: 0,
    done: false,
  };
}

const snap = g => ({ values: g.values.slice(), notes: g.notes.slice() });
const push = g => { g.history.push(snap(g)); if (g.history.length > 300) g.history.shift(); };
const peers = i => {
  const r = Math.floor(i / 9), c = i % 9, br = r - r % 3, bc = c - c % 3, out = [];
  for (let k = 0; k < 9; k++) { out.push(r * 9 + k, k * 9 + c, (br + Math.floor(k / 3)) * 9 + bc + k % 3); }
  return out.filter(j => j !== i);
};

/** Enter digit d (1-9) in cell i. Entering the same digit again clears it. Returns false when nothing changed. */
export function setValue(g, i, d) {
  if (g.done || g.given[i] || !(d >= 1 && d <= 9)) return false;
  push(g);
  if (g.values[i] === d) { g.values[i] = 0; return true; }
  g.values[i] = d; g.notes[i] = 0;
  if (d !== g.solution[i]) g.mistakes += 1;
  else for (const j of peers(i)) g.notes[j] &= ~(1 << d); // a correct entry tidies that digit's notes in its row, column and box
  if (g.values.every((v, k) => v === g.solution[k])) g.done = true;
  return true;
}

export function toggleNote(g, i, d) {
  if (g.done || g.given[i] || g.values[i] || !(d >= 1 && d <= 9)) return false;
  push(g); g.notes[i] ^= 1 << d; return true;
}

export function erase(g, i) {
  if (g.done || g.given[i] || (!g.values[i] && !g.notes[i])) return false;
  push(g); g.values[i] = 0; g.notes[i] = 0; return true;
}

/** Undo restores values and notes only. By design the mistake count is NOT reduced:
 *  undoing a wrong entry removes the digit, but the mistake stays counted. */
export function undo(g) {
  if (g.done || !g.history.length) return false;
  const s = g.history.pop(); g.values = s.values; g.notes = s.notes; return true;
}

/** Cells whose entered digit disagrees with the solution (shown as errors). */
export function wrongCells(g) {
  const out = [];
  for (let i = 0; i < 81; i++) if (!g.given[i] && g.values[i] && g.values[i] !== g.solution[i]) out.push(i);
  return out;
}

export function notesOf(g, i) { const out = []; for (let d = 1; d <= 9; d++) if (g.notes[i] & (1 << d)) out.push(d); return out; }

/** How many of each digit are correctly placed (a digit with 9 is finished). */
export function digitCounts(g) {
  const n = Array(10).fill(0);
  for (let i = 0; i < 81; i++) if (g.values[i] && g.values[i] === g.solution[i]) n[g.values[i]]++;
  return n;
}

/** Saved shape (device-local only): { values: string(81), notes: number[81], mistakes, done, seconds }. */
export function serialize(g, seconds) {
  return { id: g.id, values: g.values.join(''), notes: g.notes.slice(), mistakes: g.mistakes, done: g.done, seconds: Math.max(0, Math.floor(seconds || 0)) };
}

/** Restores a saved game onto a fresh one; ignores a save that does not belong to this puzzle or is malformed. */
export function restore(g, saved) {
  if (!saved || saved.id !== g.id || typeof saved.values !== 'string' || !/^[0-9]{81}$/.test(saved.values) || !Array.isArray(saved.notes) || saved.notes.length !== 81) return 0;
  const vals = Array.from(saved.values, Number);
  for (let i = 0; i < 81; i++) if (g.given[i] && vals[i] !== g.values[i]) return 0;
  g.values = vals;
  g.notes = saved.notes.map(x => (Number.isInteger(x) ? x & 0x3fe : 0));
  g.mistakes = Number.isInteger(saved.mistakes) && saved.mistakes >= 0 ? saved.mistakes : 0;
  g.done = g.values.every((v, k) => v === g.solution[k]);
  return Number.isInteger(saved.seconds) && saved.seconds >= 0 ? saved.seconds : 0;
}

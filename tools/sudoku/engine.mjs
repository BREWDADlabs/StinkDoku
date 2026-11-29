// tools/sudoku/engine.mjs
//
// Pure engine for Dragon Sudoku puzzles: no file system, no DOM. Developer tool only: it is not part of the app and
// is never served. Used by tools/grade-sudoku.mjs (the `stinkdoku-grade` command), tools/stinkcheck.mjs,
// tools/make-sudoku-sample.mjs and their tests (test/sudoku-grader.test.js, test/stinkcheck.test.js).
//
// Rules: a 9x9 grid with standard 3x3 boxes. Every row, column and box holds 1-9 once (Sudoku).
// Digit 1 is the Dragon: two 1s may never touch, not even diagonally (8-neighbor rule).
// Digits 2-9 may touch freely.
//
// Cells are 0..80, row-major from the top-left. A grid is an array of 81 numbers, 0 = empty.

export const SIZE = 9;
export const CELLS = 81;
export const ALL = 0x1ff; // candidate mask: bit d-1 set = digit d still possible
export const DRAGON = 1;

const rowOf = (c) => Math.floor(c / 9);
const colOf = (c) => c % 9;
const boxOf = (c) => Math.floor(rowOf(c) / 3) * 3 + Math.floor(colOf(c) / 3);

/** 27 units: rows 0-8, columns 9-17, boxes 18-26. Each is a list of 9 cells. */
export const UNITS = [];
for (let r = 0; r < 9; r++) UNITS.push(Array.from({ length: 9 }, (_, i) => r * 9 + i));
for (let c = 0; c < 9; c++) UNITS.push(Array.from({ length: 9 }, (_, i) => i * 9 + c));
for (let b = 0; b < 9; b++) {
  const r0 = Math.floor(b / 3) * 3, c0 = (b % 3) * 3;
  UNITS.push(Array.from({ length: 9 }, (_, i) => (r0 + Math.floor(i / 3)) * 9 + c0 + (i % 3)));
}

/** The 20 cells sharing a row, column or box with each cell. */
export const PEERS = Array.from({ length: CELLS }, (_, c) => {
  const out = [];
  for (let k = 0; k < CELLS; k++) {
    if (k !== c && (rowOf(k) === rowOf(c) || colOf(k) === colOf(c) || boxOf(k) === boxOf(c))) out.push(k);
  }
  return out;
});

/** The up-to-8 touching cells (orthogonal and diagonal). */
export const KING = Array.from({ length: CELLS }, (_, c) => {
  const out = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const r = rowOf(c) + dr, col = colOf(c) + dc;
    if (r >= 0 && r < 9 && col >= 0 && col < 9) out.push(r * 9 + col);
  }
  return out;
});

/** Touching cells that are NOT already peers: the only cells where the Dragon rule adds anything. */
export const KING_EXTRA = KING.map((list, c) => list.filter((k) => !PEERS[c].includes(k)));

export const POP = Array.from({ length: 512 }, (_, m) => { let n = 0; for (let x = m; x; x &= x - 1) n++; return n; });
/** BITS[mask] = the digits (1-9) in a candidate mask, ascending. */
export const BITS = Array.from({ length: 512 }, (_, m) => { const out = []; for (let d = 1; d <= 9; d++) if (m & (1 << (d - 1))) out.push(d); return out; });
const bit = (d) => 1 << (d - 1);

// 81-cell sets as three 32-bit words.
const makeSet = (cells) => { const s = new Uint32Array(3); for (const c of cells) s[c >> 5] |= 1 << (c & 31); return s; };
const inSet = (s, c) => (s[c >> 5] >>> (c & 31)) & 1;
const PEER_SET = PEERS.map(makeSet);
const DRAGON_SEE_SET = PEERS.map((p, c) => makeSet([...p, ...KING_EXTRA[c]]));
/** Cells a digit-d at c rules out: its peers, plus touching cells when d is the Dragon. */
const seeSet = (d, c, dragon = true) => (dragon && d === DRAGON ? DRAGON_SEE_SET[c] : PEER_SET[c]);

// ---- Parsing and plain checks ------------------------------------------------------------------

/** "0030…" (81 chars, 0 or . = empty) -> array of 81 numbers, or null when malformed. */
export function parseGrid(text, { allowEmpty = true } = {}) {
  if (typeof text !== 'string' || text.length !== CELLS) return null;
  const re = allowEmpty ? /^[0-9.]{81}$/ : /^[1-9]{81}$/;
  if (!re.test(text)) return null;
  return [...text].map((ch) => (ch === '.' ? 0 : Number(ch)));
}

export const gridString = (grid) => grid.join('');

/** Every row, column and box of a FULL grid holds 1-9 exactly once. */
export function isValidSudoku(grid) {
  if (!grid || grid.length !== CELLS || grid.some((v) => !(v >= 1 && v <= 9))) return false;
  return UNITS.every((u) => u.reduce((m, c) => m | bit(grid[c]), 0) === ALL);
}

/** No two Dragons (1s) touch, even diagonally. Works on full or partial grids. */
export function dragonsApart(grid) {
  for (let c = 0; c < CELLS; c++) {
    if (grid[c] === DRAGON && KING[c].some((k) => grid[k] === DRAGON)) return false;
  }
  return true;
}

/** Every given matches the solution. */
export const givensMatch = (givens, solution) => givens.every((v, c) => !v || v === solution[c]);

// ---- Exhaustive solution counter (independent of the technique grader) ------------------------

/**
 * Count solutions by backtracking (fewest-candidates cell first), stopping at `limit`.
 * `dragon: false` counts plain-Sudoku solutions (used to tell whether the Dragon rule is needed).
 * `random` (a () => [0,1) function) shuffles digit order, which turns this into a grid generator.
 * @returns {{count:number, first:number[]|null}}
 */
export function countSolutions(givens, { dragon = true, limit = 2, random = null } = {}) {
  const grid = givens.slice();
  const rowM = new Uint16Array(9), colM = new Uint16Array(9), boxM = new Uint16Array(9);
  const block = new Uint8Array(CELLS); // >0 = touches a placed Dragon
  const put = (c, d, sign) => {
    const b = bit(d), r = rowOf(c), k = colOf(c), x = boxOf(c);
    if (sign > 0) { rowM[r] |= b; colM[k] |= b; boxM[x] |= b; } else { rowM[r] &= ~b; colM[k] &= ~b; boxM[x] &= ~b; }
    if (dragon && d === DRAGON) for (const n of KING_EXTRA[c]) block[n] += sign;
  };
  for (let c = 0; c < CELLS; c++) {
    const d = grid[c];
    if (!d) continue;
    if ((rowM[rowOf(c)] | colM[colOf(c)] | boxM[boxOf(c)]) & bit(d)) return { count: 0, first: null };
    if (dragon && d === DRAGON && block[c]) return { count: 0, first: null };
    put(c, d, 1);
  }
  let count = 0, first = null;
  const options = (c) => {
    let m = ~(rowM[rowOf(c)] | colM[colOf(c)] | boxM[boxOf(c)]) & ALL;
    if (dragon && block[c]) m &= ~1;
    return m;
  };
  const dfs = () => {
    let best = -1, bestMask = 0, bestN = 10;
    for (let c = 0; c < CELLS; c++) {
      if (grid[c]) continue;
      const m = options(c), n = POP[m];
      if (!n) return;
      if (n < bestN) { best = c; bestMask = m; bestN = n; if (n === 1) break; }
    }
    if (best < 0) { count++; if (!first) first = grid.slice(); return; }
    const digits = BITS[bestMask].slice();
    if (random) for (let i = digits.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [digits[i], digits[j]] = [digits[j], digits[i]]; }
    for (const d of digits) {
      grid[best] = d; put(best, d, 1);
      dfs();
      put(best, d, -1); grid[best] = 0;
      if (count >= limit) return;
    }
  };
  dfs();
  return { count, first };
}

// ---- Logic-only technique grader --------------------------------------------------------------

/**
 * Techniques, cheapest first. The grader always applies the cheapest one that makes progress,
 * so "hardest" is the most expensive technique the puzzle actually needed.
 * Tier = the difficulty band a puzzle lands in (its hardest technique's tier).
 */
export const TECHNIQUES = [
  { name: 'naked_single', tier: 1, weight: 1, what: 'a cell with one possible creature left' },
  { name: 'hidden_single', tier: 1, weight: 1, what: 'a creature with one possible cell left in a row, column or box' },
  { name: 'dragon_touch', tier: 1, weight: 2, dragon: true, what: 'cells touching a placed Dragon cannot be a Dragon' },
  { name: 'locked', tier: 2, weight: 3, what: 'a creature confined to one line inside a box (or one box inside a line) is removed elsewhere' },
  { name: 'dragon_reach', tier: 2, weight: 4, dragon: true, what: 'a cell touching every remaining Dragon spot of some row, column or box cannot be a Dragon' },
  { name: 'naked_pair', tier: 3, weight: 5, what: 'two cells in a unit sharing the same two candidates' },
  { name: 'hidden_pair', tier: 3, weight: 5, what: 'two creatures confined to the same two cells of a unit' },
  { name: 'naked_triple', tier: 3, weight: 6, what: 'three cells in a unit sharing three candidates' },
  { name: 'hidden_triple', tier: 3, weight: 6, what: 'three creatures confined to the same three cells of a unit' },
  { name: 'naked_quad', tier: 3, weight: 7, what: 'four cells in a unit sharing four candidates' },
  { name: 'x_wing', tier: 4, weight: 8, what: 'a creature in two rows confined to the same two columns (or the reverse)' },
  { name: 'swordfish', tier: 4, weight: 9, what: 'the three-line version of an X-wing' },
  { name: 'xy_wing', tier: 4, weight: 9, what: 'a pivot cell and two pincer cells force a shared candidate out' },
  { name: 'contradiction', tier: 5, weight: 12, what: 'assuming a candidate leads, by singles and the Dragon rule alone, to an impossible board' },
];
export const MAX_TIER = 5;

export class Unsound extends Error {}

class Board {
  /** `solution` (optional) turns on the soundness guard: any wrong placement or elimination throws. */
  constructor(givens, solution = null, strictDragon = false) {
    this.grid = new Int8Array(CELLS);
    this.cand = new Uint16Array(CELLS).fill(ALL);
    this.solution = solution;
    this.strictDragon = strictDragon; // apply the Dragon rule on every placement (used for what-if checks)
    if (givens) for (let c = 0; c < CELLS; c++) if (givens[c]) this.place(c, givens[c]);
  }
  clone() {
    const b = new Board(null, null, true);
    b.grid.set(this.grid); b.cand.set(this.cand);
    for (let c = 0; c < CELLS; c++) if (b.grid[c] === DRAGON) for (const k of KING_EXTRA[c]) b.cand[k] &= ~1;
    return b;
  }
  place(c, d) {
    if (this.solution && this.solution[c] !== d) throw new Unsound(`placed ${d} at cell ${c}, solution has ${this.solution[c]}`);
    this.grid[c] = d; this.cand[c] = 0;
    const b = bit(d);
    for (const p of PEERS[c]) this.cand[p] &= ~b;
    if (this.strictDragon && d === DRAGON) for (const k of KING_EXTRA[c]) this.cand[k] &= ~1;
  }
  elim(c, b) {
    if (!(this.cand[c] & b)) return false;
    if (this.solution && bit(this.solution[c]) === b) throw new Unsound(`removed the true digit ${this.solution[c]} from cell ${c}`);
    this.cand[c] &= ~b;
    return true;
  }
  placedIn(u) { let m = 0; for (const c of u) if (this.grid[c]) m |= bit(this.grid[c]); return m; }
  solved() { return this.grid.every((v) => v > 0); }
  /** True when the position can no longer be completed. */
  broken() {
    for (let c = 0; c < CELLS; c++) if (!this.grid[c] && !this.cand[c]) return true;
    for (const u of UNITS) {
      let have = 0;
      for (const c of u) have |= this.grid[c] ? bit(this.grid[c]) : this.cand[c];
      if (have !== ALL) return true;
    }
    for (let c = 0; c < CELLS; c++) if (this.grid[c] === DRAGON && KING_EXTRA[c].some((k) => this.grid[k] === DRAGON)) return true;
    return false;
  }
}

function* combos(items, k, start = 0, acc = []) {
  if (acc.length === k) { yield acc; return; }
  for (let i = start; i <= items.length - (k - acc.length); i++) {
    acc.push(items[i]); yield* combos(items, k, i + 1, acc); acc.pop();
  }
}

function nakedSingle(s) {
  for (let c = 0; c < CELLS; c++) if (!s.grid[c] && POP[s.cand[c]] === 1) { s.place(c, BITS[s.cand[c]][0]); return true; }
  return false;
}

function hiddenSingle(s) {
  for (const u of UNITS) {
    const placed = s.placedIn(u);
    for (let d = 1; d <= 9; d++) {
      const b = bit(d);
      if (placed & b) continue;
      let n = 0, at = -1;
      for (const c of u) if (s.cand[c] & b) { n++; at = c; }
      if (n === 1) { s.place(at, d); return true; }
    }
  }
  return false;
}

function dragonTouch(s) {
  for (let c = 0; c < CELLS; c++) {
    if (s.grid[c] !== DRAGON) continue;
    let changed = false;
    for (const k of KING_EXTRA[c]) changed = s.elim(k, 1) || changed;
    if (changed) return true;
  }
  return false;
}

/** Shared by `locked` (peers only) and `dragon_reach` (digit 1 with the touching cells too). */
function intersection(s, dragonOnly) {
  for (const u of UNITS) {
    const placed = s.placedIn(u);
    for (let d = 1; d <= (dragonOnly ? DRAGON : 9); d++) {
      const b = bit(d);
      if (placed & b) continue;
      const spots = u.filter((c) => s.cand[c] & b);
      if (spots.length < 2) continue;
      const common = new Uint32Array(seeSet(d, spots[0], dragonOnly));
      for (const c of spots.slice(1)) { const t = seeSet(d, c, dragonOnly); common[0] &= t[0]; common[1] &= t[1]; common[2] &= t[2]; }
      let changed = false;
      for (let x = 0; x < CELLS; x++) if (inSet(common, x) && (s.cand[x] & b)) changed = s.elim(x, b) || changed;
      if (changed) return true;
    }
  }
  return false;
}

function nakedSubset(s, k) {
  for (const u of UNITS) {
    const open = u.filter((c) => !s.grid[c] && POP[s.cand[c]] >= 2 && POP[s.cand[c]] <= k);
    if (open.length < k) continue;
    for (const group of combos(open, k)) {
      const union = group.reduce((m, c) => m | s.cand[c], 0);
      if (POP[union] !== k) continue;
      let changed = false;
      for (const c of u) if (!s.grid[c] && !group.includes(c)) for (const d of BITS[union]) changed = s.elim(c, bit(d)) || changed;
      if (changed) return true;
    }
  }
  return false;
}

function hiddenSubset(s, k) {
  for (const u of UNITS) {
    const placed = s.placedIn(u);
    const where = [];
    for (let d = 1; d <= 9; d++) {
      if (placed & bit(d)) continue;
      let pos = 0;
      u.forEach((c, i) => { if (s.cand[c] & bit(d)) pos |= 1 << i; });
      if (POP[pos] >= 2 && POP[pos] <= k) where.push({ d, pos });
    }
    if (where.length < k) continue;
    for (const group of combos(where, k)) {
      const cells = group.reduce((m, g) => m | g.pos, 0);
      if (POP[cells] !== k) continue;
      const keep = group.reduce((m, g) => m | bit(g.d), 0);
      let changed = false;
      u.forEach((c, i) => {
        if (!(cells & (1 << i))) return;
        for (const d of BITS[s.cand[c] & ~keep]) changed = s.elim(c, bit(d)) || changed;
      });
      if (changed) return true;
    }
  }
  return false;
}

function fish(s, k) {
  for (let d = 1; d <= 9; d++) {
    const b = bit(d);
    for (const byRow of [true, false]) {
      const at = (line, i) => (byRow ? line * 9 + i : i * 9 + line);
      const lines = [];
      for (let line = 0; line < 9; line++) {
        let pos = 0;
        for (let i = 0; i < 9; i++) if (s.cand[at(line, i)] & b) pos |= 1 << i;
        if (POP[pos] >= 2 && POP[pos] <= k) lines.push({ line, pos });
      }
      if (lines.length < k) continue;
      for (const group of combos(lines, k)) {
        const cover = group.reduce((m, g) => m | g.pos, 0);
        if (POP[cover] !== k) continue;
        const base = new Set(group.map((g) => g.line));
        let changed = false;
        for (let line = 0; line < 9; line++) {
          if (base.has(line)) continue;
          for (let i = 0; i < 9; i++) if (cover & (1 << i)) changed = s.elim(at(line, i), b) || changed;
        }
        if (changed) return true;
      }
    }
  }
  return false;
}

function xyWing(s) {
  for (let p = 0; p < CELLS; p++) {
    if (s.grid[p] || POP[s.cand[p]] !== 2) continue;
    const [a, b] = BITS[s.cand[p]];
    const wings = PEERS[p].filter((q) => !s.grid[q] && POP[s.cand[q]] === 2 && POP[s.cand[q] & s.cand[p]] === 1);
    for (const q1 of wings) {
      if (!(s.cand[q1] & bit(a))) continue;
      const c = BITS[s.cand[q1] & ~bit(a)][0];
      for (const q2 of wings) {
        if (q2 === q1 || s.cand[q2] !== (bit(b) | bit(c))) continue;
        const s1 = seeSet(c, q1), s2 = seeSet(c, q2);
        let changed = false;
        for (let x = 0; x < CELLS; x++) {
          if (x === q1 || x === q2 || x === p || !(s.cand[x] & bit(c))) continue;
          if (inSet(s1, x) && inSet(s2, x)) changed = s.elim(x, bit(c)) || changed;
        }
        if (changed) return true;
      }
    }
  }
  return false;
}

/** Singles + the Dragon rule only, on a what-if copy. Returns true when the copy breaks. */
function breaksUnderSingles(t) {
  for (;;) {
    if (t.broken()) return true;
    if (t.solved()) return false;
    if (nakedSingle(t) || hiddenSingle(t)) continue;
    return false;
  }
}

function contradiction(s) {
  const open = [];
  for (let c = 0; c < CELLS; c++) if (!s.grid[c]) open.push(c);
  open.sort((x, y) => POP[s.cand[x]] - POP[s.cand[y]] || x - y);
  for (const c of open) {
    for (const d of BITS[s.cand[c]]) {
      const t = s.clone();
      t.place(c, d);
      if (breaksUnderSingles(t)) { s.elim(c, bit(d)); return true; }
    }
  }
  return false;
}

const APPLY = {
  naked_single: nakedSingle,
  hidden_single: hiddenSingle,
  dragon_touch: dragonTouch,
  locked: (s) => intersection(s, false),
  dragon_reach: (s) => intersection(s, true),
  naked_pair: (s) => nakedSubset(s, 2),
  hidden_pair: (s) => hiddenSubset(s, 2),
  naked_triple: (s) => nakedSubset(s, 3),
  hidden_triple: (s) => hiddenSubset(s, 3),
  naked_quad: (s) => nakedSubset(s, 4),
  x_wing: (s) => fish(s, 2),
  swordfish: (s) => fish(s, 3),
  xy_wing: xyWing,
  contradiction,
};

/**
 * Solve by logic only (no guessing, no backtracking), cheapest technique first.
 * With `solution`, every placement and elimination is checked against it (soundness guard).
 * @returns {{solved:boolean, sound:boolean, error?:string, steps:Object<string,number>,
 *   score:number, tier:number|null, hardest:string|null, dragonSteps:number}}
 */
export function grade(givens, solution = null) {
  const s = new Board(null, solution);
  const steps = Object.fromEntries(TECHNIQUES.map((t) => [t.name, 0]));
  try {
    for (let c = 0; c < CELLS; c++) if (givens[c]) s.place(c, givens[c]);
    outer: while (!s.solved()) {
      for (const t of TECHNIQUES) {
        if (APPLY[t.name](s)) { steps[t.name]++; continue outer; }
      }
      break;
    }
  } catch (e) {
    if (e instanceof Unsound) return { solved: false, sound: false, error: e.message, steps, score: 0, tier: null, hardest: null, dragonSteps: 0 };
    throw e;
  }
  const solved = s.solved() && (!solution || s.grid.every((v, c) => v === solution[c]));
  let score = 0, hardest = null;
  for (const t of TECHNIQUES) {
    if (!steps[t.name]) continue;
    score += steps[t.name] * t.weight;
    if (!hardest || t.tier > hardest.tier || (t.tier === hardest.tier && t.weight > hardest.weight)) hardest = t;
  }
  return {
    solved, sound: true, steps, score,
    tier: solved && hardest ? hardest.tier : null,
    hardest: hardest ? hardest.name : null,
    dragonSteps: steps.dragon_touch + steps.dragon_reach,
  };
}

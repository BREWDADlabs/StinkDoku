// A second, plain statement of the board rules, for the store's fuzz test. It is written from the rules as the
// player knows them, not from core/board.ts, so when thousands of random games agree move for move the rules are
// what they are meant to be. Test code only.
import type { Puzzle } from '../../core/puzzle';

export interface Model {
  puzzle: Puzzle;
  marks: number[]; // 0 empty, 1 scratch, 2 dragon
  puffs: number;
  hints: number;
  wrongs: number;
  done: boolean;
  lost: boolean;
  undo: number[][];
  redo: number[][];
  lastTap: { cell: number; t: number } | null;
  secondWindUsed: boolean;
  /** A wrong dragon costs no puff: relaxed play, or the tutorial. */
  forgiven: boolean;
  /** Right dragons placed since the model was made, re-placements after an undo included. */
  placed: number;
}

export function newModel(puzzle: Puzzle, forgiven: boolean, placed = 0): Model {
  return { puzzle, marks: Array<number>(puzzle.n * puzzle.n).fill(0), puffs: 3, hints: 0, wrongs: 0, done: false, lost: false, undo: [], redo: [], lastTap: null, secondWindUsed: false, forgiven, placed };
}

const over = (m: Model): boolean => m.done || m.lost;

/** Restart on a board in play: the board is cleared; puffs, hints and mistakes carry on. (A lost or won board starts a new try.) */
export function restart(m: Model): void {
  m.marks = m.marks.map(() => 0);
  m.undo = [];
  m.redo = [];
  m.lastTap = null;
}
const isReal = (m: Model, cell: number): boolean => m.puzzle.solution[Math.floor(cell / m.puzzle.n)] === cell % m.puzzle.n;

function change(m: Model, marks: number[]): void {
  m.undo = [...m.undo, m.marks].slice(-120);
  m.redo = [];
  m.marks = marks;
  m.lastTap = null;
}

/** A dragon is tried on a square: a real one stays, a wrong one costs a puff (unless forgiven) and leaves no mark. */
export function place(m: Model, cell: number): void {
  if (over(m) || m.marks[cell] === 2) return;
  m.lastTap = null;
  if (!isReal(m, cell)) {
    m.wrongs++;
    if (!m.forgiven) m.puffs--;
    m.lost = m.puffs <= 0;
    return;
  }
  change(m, m.marks.map((mark, i) => (i === cell ? 2 : mark)));
  m.placed++;
  m.done = m.puzzle.solution.every((col, row) => m.marks[row * m.puzzle.n + col] === 2);
}

/** One tap: an empty square is scratched, a scratch comes off, a dragon stays. */
export function tap(m: Model, cell: number, t: number): void {
  if (over(m) || m.marks[cell] === 2) return;
  const scratch = m.marks[cell] === 0;
  change(m, m.marks.map((mark, i) => (i === cell ? (scratch ? 1 : 0) : mark)));
  if (scratch) m.lastTap = { cell, t };
}

/** The second tap of a double-tap: a dragon when the first tap made the scratch within 800 ms, else one more tap. */
export function doubleTap(m: Model, cell: number, t: number): void {
  if (over(m)) return;
  const quick = m.lastTap !== null && m.lastTap.cell === cell && t - m.lastTap.t >= 0 && t - m.lastTap.t <= 800;
  if (m.marks[cell] === 1 && quick) place(m, cell);
  else tap(m, cell, t);
}

/** A swipe: scratches the empty squares it crosses, or takes scratches off. Dragons are never touched. */
export function paint(m: Model, cells: number[], mode: 'x' | 'erase'): void {
  if (over(m)) return;
  const [from, to] = mode === 'x' ? [0, 1] : [1, 0];
  if (!cells.some((c) => m.marks[c] === from)) return;
  change(m, m.marks.map((mark, i) => (cells.includes(i) && mark === from ? to : mark)));
}

/** Undo and redo move the marks only: puffs, mistakes and hints stay as they are. */
export function undo(m: Model): void {
  const back = m.undo[m.undo.length - 1];
  if (over(m) || !back) return;
  m.redo = [...m.redo, m.marks];
  m.undo = m.undo.slice(0, -1);
  m.marks = back;
  m.lastTap = null;
}

export function redo(m: Model): void {
  const forward = m.redo[m.redo.length - 1];
  if (over(m) || !forward) return;
  m.undo = [...m.undo, m.marks];
  m.redo = m.redo.slice(0, -1);
  m.marks = forward;
  m.lastTap = null;
}

/** Second wind: once per try, a lost game goes on with one puff. */
export function secondWind(m: Model): void {
  if (!m.lost || m.secondWindUsed || m.done) return;
  m.lost = false;
  m.puffs = 1;
  m.secondWindUsed = true;
}

/** Everything a board must be at every moment, whatever was tapped; returns what is broken, in words. */
export function boardFaults(marks: readonly number[], puzzle: Puzzle, puffs: number, hints: number): string[] {
  const { n, regions, solution } = puzzle;
  const faults: string[] = [];
  const dragons = marks.flatMap((mark, i) => (mark === 2 ? [i] : []));
  if (marks.length !== n * n || marks.some((mark) => mark !== 0 && mark !== 1 && mark !== 2)) faults.push('marks are not a full board of 0, 1, 2');
  if (dragons.some((d) => solution[Math.floor(d / n)] !== d % n)) faults.push('a dragon stands on a wrong square');
  for (const [k, a] of dragons.entries()) {
    for (const b of dragons.slice(k + 1)) {
      const rows = Math.abs(Math.floor(a / n) - Math.floor(b / n));
      const cols = Math.abs((a % n) - (b % n));
      if (rows <= 1 && cols <= 1) faults.push('two dragons touch');
      if (rows === 0 || cols === 0 || regions[a] === regions[b]) faults.push('two dragons share a row, a column or an area');
    }
  }
  if (!Number.isInteger(puffs) || puffs < 0 || puffs > 3) faults.push(`puffs ${puffs}`);
  if (!Number.isInteger(hints) || hints < 0 || hints > 3) faults.push(`hints ${hints}`);
  return faults;
}

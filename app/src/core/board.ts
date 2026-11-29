// Board state and the pure reducers that change it. Marks:
// a claw is a scratch, a dragon is a placed dragon. A placed dragon is locked. A wrong dragon
// costs a puff and stores no mark. Undo never restores puffs or hints.
import type { Puzzle } from './puzzle';

export type Mark = 0 | 1 | 2;
export const EMPTY: Mark = 0;
export const CLAW: Mark = 1;
export const DRAGON: Mark = 2;

export const UNDO_LIMIT = 120;
export const START_PUFFS = 3;
export const DOUBLE_TAP_MS = 400;

export interface LastTap {
  index: number;
  t: number;
}

export interface Play {
  puzzle: Puzzle;
  marks: Mark[];
  puffs: number;
  hintsUsed: number;
  elapsedMs: number;
  undo: Mark[][];
  redo: Mark[][];
  /** The last tap that made a claw, kept only for a double-tap inside the window. */
  lastTap: LastTap | null;
  done: boolean;
  lost: boolean;
  /** Second wind (campaign): once per attempt, a lost game goes on with one puff. Not saved. */
  secondWindUsed: boolean;
  /** Relaxed play (a setting): a wrong dragon is counted but costs no puff and the game cannot be lost. Not saved. */
  relaxed?: boolean;
  /** The tutorial and the lessons: a wrong dragon is counted but costs no puff, so a learner cannot lose. Not saved. */
  forgiving?: boolean;
  /** Wrong dragons placed on this board so far. Not saved. */
  wrongs?: number;
}

export function createPlay(puzzle: Puzzle, puffs: number = START_PUFFS): Play {
  return {
    puzzle,
    marks: Array<Mark>(puzzle.n * puzzle.n).fill(EMPTY),
    puffs,
    hintsUsed: 0,
    elapsedMs: 0,
    undo: [],
    redo: [],
    lastTap: null,
    done: false,
    lost: false,
    secondWindUsed: false,
  };
}

export function markOf(play: Play, index: number): Mark {
  return (play.marks[index] ?? EMPTY) as Mark;
}

/** True when every row's solution cell holds a placed dragon. */
export function isWon(play: Play): boolean {
  const { n, solution } = play.puzzle;
  return solution.every((col, row) => markOf(play, row * n + col) === DRAGON) && n > 0;
}

function over(play: Play): boolean {
  return play.done || play.lost;
}

/** Stores a new marks array, pushing the old one onto undo (limit UNDO_LIMIT). */
function commit(play: Play, marks: Mark[]): Play {
  const undo = [...play.undo, play.marks].slice(-UNDO_LIMIT);
  return { ...play, marks, undo, redo: [], lastTap: null };
}

function withMark(play: Play, index: number, mark: Mark): Play {
  const marks = play.marks.slice();
  marks[index] = mark;
  return commit(play, marks);
}

/**
 * The gesture recogniser times a double-tap from finger down to finger down; the taps reach the store at each lift. A
 * second press held a little longer than the first is still the same double-tap, so the lifts get this much extra time.
 */
export const LIFT_SLACK_MS = 400;

function inWindow(play: Play, index: number, now: number): boolean {
  const last = play.lastTap;
  return last !== null && last.index === index && now - last.t >= 0 && now - last.t <= DOUBLE_TAP_MS + LIFT_SLACK_MS;
}

/** A wrong dragon costs a puff and stores nothing. A right one is stored, then the win is checked. */
export function placeDragon(play: Play, index: number): Play {
  if (over(play) || markOf(play, index) === DRAGON) return play;
  const { n, solution } = play.puzzle;
  const row = Math.floor(index / n);
  const col = index % n;
  if (solution[row] !== col) {
    const wrongs = (play.wrongs ?? 0) + 1;
    if (play.relaxed || play.forgiving) return { ...play, wrongs, lastTap: null };
    const puffs = play.puffs - 1;
    return { ...play, puffs, wrongs, lost: puffs <= 0, lastTap: null };
  }
  const next = withMark(play, index, DRAGON);
  return { ...next, done: isWon(next) };
}

/** One tap: empty -> claw (remembered for a double-tap); claw -> cleared; dragon -> nothing. */
export function tapCell(play: Play, index: number, now: number): Play {
  if (over(play)) return play;
  const mark = markOf(play, index);
  if (mark === DRAGON) return play;
  if (mark === EMPTY) return { ...withMark(play, index, CLAW), lastTap: { index, t: now } };
  return withMark(play, index, EMPTY);
}

/** A double-tap places a dragon only when the claw came from a tap inside the window; otherwise it is one tap. */
export function doubleTapCell(play: Play, index: number, now: number): Play {
  if (over(play)) return play;
  if (markOf(play, index) === CLAW && inWindow(play, index, now)) return placeDragon(play, index);
  return tapCell(play, index, now);
}

/**
 * Places a dragon outright from empty or claw (a locked dragon is ignored): the Dragon tool's tap and the D key.
 * The name is from when a hold did this; no gesture maps a hold to it any more.
 */
export function longPress(play: Play, index: number): Play {
  return placeDragon(play, index);
}

/**
 * A whole swipe in one step. Mode 'x' (started on an empty cell) scratches empty cells;
 * mode 'erase' (started on a claw) clears claws. Dragons are never touched.
 */
export function paintCells(play: Play, cells: number[], mode: 'x' | 'erase'): Play {
  if (over(play)) return play;
  const marks = play.marks.slice();
  let changed = false;
  for (const index of cells) {
    const mark = markOf(play, index);
    if (mode === 'x' && mark === EMPTY) {
      marks[index] = CLAW;
      changed = true;
    } else if (mode === 'erase' && mark === CLAW) {
      marks[index] = EMPTY;
      changed = true;
    }
  }
  return changed ? commit(play, marks) : play;
}

/** Swipe mode from the cell the swipe starts on; null means the swipe does nothing (a dragon). */
/**
 * The marks as they look while a swipe is still under the finger: the squares it has covered already show
 * (mode 'x') or lose (mode 'erase') their claw. Same rule as paintCells; nothing is saved until the swipe ends.
 */
export function swipeMarks(marks: readonly Mark[], cells: readonly number[], mode: 'x' | 'erase' | null): readonly Mark[] {
  if (!mode || cells.length === 0) return marks;
  const out = marks.slice();
  for (const index of cells) {
    const mark = out[index] ?? EMPTY;
    if (mode === 'x' && mark === EMPTY) out[index] = CLAW;
    else if (mode === 'erase' && mark === CLAW) out[index] = EMPTY;
  }
  return out;
}

export function swipeMode(startMark: Mark): 'x' | 'erase' | null {
  if (startMark === EMPTY) return 'x';
  if (startMark === CLAW) return 'erase';
  return null;
}

export function undo(play: Play): Play {
  const previous = play.undo[play.undo.length - 1];
  if (previous === undefined) return play;
  return { ...play, marks: previous, undo: play.undo.slice(0, -1), redo: [...play.redo, play.marks], lastTap: null };
}

export function redo(play: Play): Play {
  const next = play.redo[play.redo.length - 1];
  if (next === undefined) return play;
  return { ...play, marks: next, redo: play.redo.slice(0, -1), undo: [...play.undo, play.marks], lastTap: null };
}

/** Counts a hint. It never changes marks, puffs or the undo stack. */
export function applyHint(play: Play): Play {
  return { ...play, hintsUsed: play.hintsUsed + 1 };
}

/** Second wind: a lost campaign game goes on with one puff, once per attempt. Returns the same play when not allowed. */
export function secondWind(play: Play): Play {
  if (!play.lost || play.secondWindUsed || play.done) return play;
  return { ...play, lost: false, puffs: 1, secondWindUsed: true };
}

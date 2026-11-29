/* eslint-disable max-lines -- the chain technique grew this file past the limit */
// The logic solver: it rates a board, records each deduction and includes the chain technique. The techniques
// always run in the same order, so a board the first four techniques solve always gets the same steps, score
// and tier.
// Techniques, cheapest first:
//   single (weight 1): a row, column or colour has one place left.
//   line   (weight 3): a colour fits in one row/column only (or a line fits one colour only).
//   reach  (weight 5): a dragon here would leave an open row, column or colour with no place.
//   set    (weight 8): k colours confined to k lines (or the reverse).
//   chain  (weight 20): suppose a dragon here and play the cheap techniques out; a died board crosses it out.
// A dragon crosses out its row, column, colour and the 8 touching cells. No guessing.

export type Technique = 'single' | 'line' | 'reach' | 'set' | 'chain';
export type Uses = Record<Technique, number>;

export interface Because {
  rows: number[];
  cols: number[];
  regions: number[];
  cells: number[];
}

/** The line that ran out of places in a chain's dead end: a row, a column or a coloured area (by index). */
export interface DeadEnd {
  kind: 'row' | 'col' | 'region';
  index: number;
}

/** Why a chain step crossed a square out: what it supposed, the first dragons that forced, and what ran dry. */
export interface ChainEvidence {
  /** The square supposed to hold a dragon. */
  supposed: number;
  /** The first dragons the supposition forced, in order, at most MAX_FORCED_SHOWN of them. */
  forced: number[];
  /** How many dragons were forced in all (forced is cut to the first few). */
  forcedTotal: number;
  /** The open row, column or colour left with no place. */
  deadEnd: DeadEnd;
  /** How many cross-outs (line, reach, set) the play-out needed besides the forced dragons; 0 means dragons alone ran the line dry. */
  quiet: number;
}

/** One logical deduction: place a dragon, or cross out cells, and why. */
export interface Step {
  technique: Technique;
  place: number | null;
  eliminate: number[];
  because: Because;
  /** Only on a chain step: the supposition, what it forced, and the dead end. */
  chain?: ChainEvidence;
  /** Only on a line or set step: 'colors' when the colours are shut in the lines (the rest of the lines goes), 'lines' when the lines are shut in the colours (the rest of the colours goes). */
  owner?: 'colors' | 'lines';
  /** Only on a reach step: the row, column or colour a dragon on that square would leave with no place. */
  starved?: DeadEnd;
}

export const MAX_FORCED_SHOWN = 4;

export interface RateResult {
  solved: boolean;
  /** Hardest technique used: 0 single, 1 line, 2 reach, 3 set, 4 chain; 5 when even chain would need a guess. */
  tier: number;
  /** Weighted sum of technique uses; Infinity when the board is not solved by logic. */
  score: number;
  uses: Uses;
}

export interface SolveResult extends RateResult {
  steps: Step[];
}

const WEIGHT: Uses = { single: 1, line: 3, reach: 5, set: 8, chain: 20 };
const TIER = { single: 0, line: 1, reach: 2, set: 3, chain: 4, guess: 5 } as const;

interface State {
  n: number;
  regions: number[];
  cand: boolean[];
  placed: number[];
  rowsDone: Set<number>;
  colsDone: Set<number>;
  regDone: Set<number>;
}

const rowOf = (s: State, i: number): number => Math.floor(i / s.n);
const colOf = (s: State, i: number): number => i % s.n;
const regionOf = (s: State, i: number): number => s.regions[i] as number;

function newState(n: number, regions: number[]): State {
  return {
    n,
    regions,
    cand: Array<boolean>(n * n).fill(true),
    placed: [],
    rowsDone: new Set(),
    colsDone: new Set(),
    regDone: new Set(),
  };
}

function combos(items: number[], k: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, pick: number[]): void => {
    if (pick.length === k) {
      out.push(pick.slice());
      return;
    }
    for (let i = start; i < items.length; i++) {
      pick.push(items[i] as number);
      rec(i + 1, pick);
      pick.pop();
    }
  };
  rec(0, []);
  return out;
}

function cellsWhere(s: State, pred: (i: number) => boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.n * s.n; i++) if (s.cand[i] && pred(i)) out.push(i);
  return out;
}

function openOf(s: State, done: Set<number>): number[] {
  return [...Array(s.n).keys()].filter((x) => !done.has(x));
}

/** Places a dragon and returns the other cells it crosses out (not the cell itself). */
function place(s: State, i: number): number[] {
  s.placed.push(i);
  s.rowsDone.add(rowOf(s, i));
  s.colsDone.add(colOf(s, i));
  s.regDone.add(regionOf(s, i));
  const removed: number[] = [];
  for (let j = 0; j < s.n * s.n; j++) {
    if (
      rowOf(s, j) === rowOf(s, i) ||
      colOf(s, j) === colOf(s, i) ||
      regionOf(s, j) === regionOf(s, i) ||
      (Math.abs(rowOf(s, j) - rowOf(s, i)) <= 1 && Math.abs(colOf(s, j) - colOf(s, i)) <= 1)
    ) {
      if (s.cand[j] && j !== i) removed.push(j);
      s.cand[j] = false;
    }
  }
  return removed;
}

/** Crosses out the listed cells that are still open; returns the ones it changed. */
function kill(s: State, list: number[]): number[] {
  const changed: number[] = [];
  for (const j of list) {
    if (s.cand[j]) {
      s.cand[j] = false;
      changed.push(j);
    }
  }
  return changed;
}

function trySingle(s: State): Step | null {
  const axes: [number, Set<number>, (i: number) => number][] = [
    [0, s.rowsDone, (i) => rowOf(s, i)],
    [1, s.colsDone, (i) => colOf(s, i)],
    [2, s.regDone, (i) => regionOf(s, i)],
  ];
  for (const [axis, done, key] of axes) {
    for (let x = 0; x < s.n; x++) {
      if (done.has(x)) continue;
      const c = cellsWhere(s, (i) => key(i) === x);
      if (c.length === 1) {
        const i = c[0] as number;
        const removed = place(s, i);
        return {
          technique: 'single',
          place: i,
          eliminate: removed,
          because: { rows: axis === 0 ? [x] : [], cols: axis === 1 ? [x] : [], regions: axis === 2 ? [x] : [], cells: [i] },
        };
      }
    }
  }
  return null;
}

/** k colours confined to k lines, or k lines confined to k colours. axis 0 = rows, 1 = columns. */
function trySets(s: State, k: number, axis: 0 | 1): Step | null {
  const lineOf = (i: number): number => (axis === 0 ? rowOf(s, i) : colOf(s, i));
  const technique: Technique = k === 1 ? 'line' : 'set';
  const lineList = (lines: number[]): Because =>
    axis === 0
      ? { rows: lines, cols: [], regions: [], cells: [] }
      : { rows: [], cols: lines, regions: [], cells: [] };
  const lines = axis === 0 ? openOf(s, s.rowsDone) : openOf(s, s.colsDone);
  for (const gs of combos(openOf(s, s.regDone), k)) {
    const ls = new Set<number>();
    for (const i of cellsWhere(s, (i) => gs.includes(regionOf(s, i)))) ls.add(lineOf(i));
    if (ls.size !== k) continue;
    const killed = kill(s, cellsWhere(s, (i) => ls.has(lineOf(i)) && !gs.includes(regionOf(s, i))));
    if (killed.length > 0) {
      const because = lineList([...ls]);
      return { technique, place: null, eliminate: killed, because: { ...because, regions: gs }, owner: 'colors' };
    }
  }
  for (const ls of combos(lines, k)) {
    const gs = new Set<number>();
    for (const i of cellsWhere(s, (i) => ls.includes(lineOf(i)))) gs.add(regionOf(s, i));
    if (gs.size !== k) continue;
    const killed = kill(s, cellsWhere(s, (i) => gs.has(regionOf(s, i)) && !ls.includes(lineOf(i))));
    if (killed.length > 0) {
      return { technique, place: null, eliminate: killed, because: { ...lineList(ls), regions: [...gs] }, owner: 'lines' };
    }
  }
  return null;
}

/** A dragon on cell i would leave an open row, column or colour with no candidate left. */
function trySuffocate(s: State): Step | null {
  for (let i = 0; i < s.n * s.n; i++) {
    if (!s.cand[i]) continue;
    const r = rowOf(s, i);
    const c = colOf(s, i);
    const g = regionOf(s, i);
    const gone = (j: number): boolean =>
      rowOf(s, j) === r ||
      colOf(s, j) === c ||
      regionOf(s, j) === g ||
      (Math.abs(rowOf(s, j) - r) <= 1 && Math.abs(colOf(s, j) - c) <= 1);
    const left = cellsWhere(s, (j) => !gone(j));
    const rs = new Set(left.map((j) => rowOf(s, j)));
    const cs = new Set(left.map((j) => colOf(s, j)));
    const gs = new Set(left.map((j) => regionOf(s, j)));
    // A coloured area that runs dry is named first: it is the easiest of the three to see on the board.
    const dryArea = openOf(s, s.regDone).find((x) => x !== g && !gs.has(x));
    const dryRow = openOf(s, s.rowsDone).find((x) => x !== r && !rs.has(x));
    const dryCol = openOf(s, s.colsDone).find((x) => x !== c && !cs.has(x));
    const starved: DeadEnd | null =
      dryArea !== undefined ? { kind: 'region', index: dryArea } : dryRow !== undefined ? { kind: 'row', index: dryRow } : dryCol !== undefined ? { kind: 'col', index: dryCol } : null;
    if (starved) {
      s.cand[i] = false;
      return { technique: 'reach', place: null, eliminate: [i], because: { rows: [r], cols: [c], regions: [g], cells: [i] }, starved };
    }
  }
  return null;
}

function trySetsLarger(s: State): Step | null {
  for (let k = 2; k <= Math.max(2, Math.floor(openOf(s, s.regDone).length / 2)); k++) {
    const step = trySets(s, k, 0) ?? trySets(s, k, 1);
    if (step) return step;
  }
  return null;
}

/** A private copy of a state, for playing a supposition out without touching the real one. */
function cloneState(s: State): State {
  return { n: s.n, regions: s.regions, cand: s.cand.slice(), placed: s.placed.slice(),
    rowsDone: new Set(s.rowsDone), colsDone: new Set(s.colsDone), regDone: new Set(s.regDone) };
}

/** A dead end: some open row, column or colour has no candidate cell left, so no dragon can finish it. */
function deadEndOf(s: State): DeadEnd | null {
  const any = (inLine: (i: number) => boolean): boolean => s.cand.some((open, i) => open === true && inLine(i));
  for (let x = 0; x < s.n; x++) {
    if (!s.rowsDone.has(x) && !any((i) => rowOf(s, i) === x)) return { kind: 'row', index: x };
    if (!s.colsDone.has(x) && !any((i) => colOf(s, i) === x)) return { kind: 'col', index: x };
    if (!s.regDone.has(x) && !any((i) => regionOf(s, i) === x)) return { kind: 'region', index: x };
  }
  return null;
}

/**
 * "What if" on one square: place a candidate on a private copy and keep playing the cheap techniques; if a line or
 * colour runs out of squares the supposition dies, and the step that crosses the square out comes back. The real
 * state is not touched. Only a proven dead end counts, so a real dragon's square is never crossed out.
 */
function chainAt(s: State, i: number): Step | null {
  const t = cloneState(s);
  place(t, i);
  let dead = deadEndOf(t);
  let quiet = 0;
  for (let guard = 0; !dead && guard < 200; guard++) {
    const step = basic(t);
    if (!step) break;
    if (step.place === null) quiet++;
    dead = deadEndOf(t);
  }
  if (!dead) return null;
  const forcedAll = t.placed.slice(s.placed.length + 1); // t.placed = the real dragons, then the supposed one, then the forced ones
  const chain: ChainEvidence = { supposed: i, forced: forcedAll.slice(0, MAX_FORCED_SHOWN), forcedTotal: forcedAll.length, deadEnd: dead, quiet };
  return { technique: 'chain', place: null, eliminate: [i], because: { rows: [rowOf(s, i)], cols: [colOf(s, i)], regions: [regionOf(s, i)], cells: [i] }, chain };
}

/** One step of "what if" (weight 20, tier 4): the first open square, in reading order, whose supposition dies. */
function tryChain(s: State): Step | null {
  for (let i = 0; i < s.n * s.n; i++) {
    if (!s.cand[i]) continue;
    const step = chainAt(s, i);
    if (step) {
      s.cand[i] = false;
      return step;
    }
  }
  return null;
}

/**
 * The "what if" that is easiest to follow, for a hint: one where the forced dragons alone run a line dry comes
 * before one that also needs cross-outs in between, then the fewest forced dragons. Grading never uses this
 * (solve() keeps the first in reading order, which the stored level scores depend on).
 */
function easiestChain(s: State): Step | null {
  let best: Step | null = null;
  const cost = (step: Step): number => {
    const c = step.chain as ChainEvidence;
    return (c.quiet > 0 ? 1e6 : 0) + c.forcedTotal * 1e3 + c.quiet;
  };
  for (let i = 0; i < s.n * s.n; i++) {
    if (!s.cand[i]) continue;
    const step = chainAt(s, i);
    if (step && (!best || cost(step) < cost(best))) best = step;
    if (best && cost(best) <= 1e3) break; // one forced dragon at most and no cross-outs: nothing easier to find, stop looking
  }
  return best;
}

/** The next deduction of the four cheap techniques, cheapest first. It changes the state it returns from. */
function basic(s: State): Step | null {
  return trySingle(s) ?? trySets(s, 1, 0) ?? trySets(s, 1, 1) ?? trySuffocate(s) ?? trySetsLarger(s);
}

/** The next deduction, cheapest technique first; the chain only runs when the four cheap techniques stall. */
function nextDeduction(s: State): Step | null {
  return basic(s) ?? tryChain(s);
}

/** Solves by logic alone and records every deduction. */
export function solve(n: number, regions: number[]): SolveResult {
  const s = newState(n, regions);
  const uses: Uses = { single: 0, line: 0, reach: 0, set: 0, chain: 0 };
  const steps: Step[] = [];
  let guard = 0;
  while (s.placed.length < n && guard++ < 500) {
    const step = nextDeduction(s);
    if (!step) break;
    steps.push(step);
    uses[step.technique]++;
  }
  const solved = s.placed.length === n;
  const tier = !solved ? TIER.guess
    : uses.chain ? TIER.chain : uses.set ? TIER.set : uses.reach ? TIER.reach : uses.line ? TIER.line : TIER.single;
  const score = solved
    ? uses.single * WEIGHT.single + uses.line * WEIGHT.line + uses.reach * WEIGHT.reach + uses.set * WEIGHT.set + uses.chain * WEIGHT.chain
    : Infinity;
  return { solved, tier, score, uses, steps };
}

/** Same result as solve(), without the steps (the campaign's scores). */
export function rateLogic(n: number, regions: number[]): RateResult {
  const { solved, tier, score, uses } = solve(n, regions);
  return { solved, tier, score, uses };
}

/**
 * The next deduction from the board as the player has it, for a hint. It starts from the given dragons and from
 * every square the player already has out (known[cell] true: scratched, or ruled out by a dragon), so the reason it
 * gives is one the player can see on the board, and it never names a square that is already out.
 * `known` must be honest: a scratched square that really holds a dragon has to be cleared first (hints.ts does).
 */
export function nextStep(n: number, regions: number[], dragons: number[], known: boolean[]): Step | null {
  const s = newState(n, regions);
  for (const d of dragons) place(s, d);
  for (let i = 0; i < n * n; i++) if (known[i] === true) s.cand[i] = false;
  if (s.placed.length >= n || deadEndOf(s)) return null;
  return basic(s) ?? easiestChain(s);
}

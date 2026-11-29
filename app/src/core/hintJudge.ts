// A second opinion on a hint, for tests. It looks only at the board the player sees (the marks and what the placed
// dragons rule out) and at what the hint claims, and says in words whatever does not hold. It shares nothing with the
// solver: every claim is checked from the rules alone, and a "what if" is checked by trying every way to finish.
import { CLAW, DRAGON, type Play } from './board';
import type { Hint } from './hints';

interface View {
  n: number;
  cells: number[];
  row: (i: number) => number;
  col: (i: number) => number;
  area: (i: number) => number;
  isSolution: (i: number) => boolean;
  dragons: number[];
  /** True when a dragon on d rules square i out. */
  blocks: (d: number, i: number) => boolean;
  /** Squares still open with these dragons on the board: not marked, not ruled out. */
  openWith: (dragons: number[]) => (i: number) => boolean;
}

function viewOf(play: Play): View {
  const { n, regions, solution } = play.puzzle;
  const row = (i: number): number => Math.floor(i / n);
  const col = (i: number): number => i % n;
  const area = (i: number): number => regions[i] as number;
  const blocks = (d: number, i: number): boolean =>
    row(d) === row(i) || col(d) === col(i) || area(d) === area(i) || (Math.abs(row(d) - row(i)) <= 1 && Math.abs(col(d) - col(i)) <= 1);
  const cells = [...Array(n * n).keys()];
  return {
    n, cells, row, col, area, blocks,
    isSolution: (i) => solution[row(i)] === col(i),
    dragons: cells.filter((i) => play.marks[i] === DRAGON),
    openWith: (dragons) => (i) => play.marks[i] === 0 && !dragons.some((d) => blocks(d, i)),
  };
}

const sameSet = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/** "Only one open square left": the lit line really has one open square, and it is the hinted one. */
function judgeSingle(v: View, h: Hint, kind: string): string[] {
  const hl = h.highlight;
  const [lit, key] = kind === 'row' ? [hl.rows, v.row] : kind === 'col' ? [hl.cols, v.col] : [hl.regions, v.area];
  if (lit.length !== 1) return ['single: does not light exactly one line'];
  const open = v.cells.filter((i) => key(i) === lit[0] && v.openWith(v.dragons)(i));
  const faults = h.placement && open.length === 1 && open[0] === h.cells[0] ? [] : ['single: the line does not have exactly one open square'];
  return h.speaker === v.area(h.cells[0] as number) ? faults : [...faults, 'wrong speaker'];
}

/** A line or a set: the colors really are shut in the lines (or the lines in the colors), and the squares to cross out are exactly the rest. */
function judgeLines(v: View, h: Hint, name: string, axis: string, owner: string): string[] {
  const hl = h.highlight;
  const lineOf = axis === 'row' ? v.row : v.col;
  const lines = axis === 'row' ? hl.rows : hl.cols;
  const colors = hl.regions;
  const open = v.openWith(v.dragons);
  const faults: string[] = [];
  if ((axis === 'row' ? hl.cols : hl.rows).length > 0) faults.push('lights rows and columns at once');
  if (lines.length !== colors.length) faults.push('colors and lines differ in number');
  if (name === 'line' ? colors.length !== 1 : colors.length < 2 || h.count !== colors.length) faults.push('wrong count for the sentence');
  if (v.dragons.some((d) => colors.includes(v.area(d)) || lines.includes(lineOf(d)))) faults.push('names a finished color or line');
  const inLines = (i: number): boolean => lines.includes(lineOf(i));
  const inColors = (i: number): boolean => colors.includes(v.area(i));
  if (owner === 'colors') {
    if (v.cells.some((i) => open(i) && inColors(i) && !inLines(i))) faults.push('the colors do not fit only in the lines');
    if (!sameSet(h.cells, v.cells.filter((i) => open(i) && inLines(i) && !inColors(i)))) faults.push('the squares are not exactly the rest of the lines');
  } else {
    if (v.cells.some((i) => open(i) && inLines(i) && !inColors(i))) faults.push('the lines are not shut in the colors');
    if (!sameSet(h.cells, v.cells.filter((i) => open(i) && inColors(i) && !inLines(i)))) faults.push('the squares are not exactly the rest of the colors');
  }
  if (h.speaker === undefined || !colors.includes(h.speaker)) faults.push('wrong speaker');
  return faults;
}

/** True when the board can still be finished with these dragons on it, trying every way (no solver). */
function canFinish(v: View, play: Play, dragons: number[]): boolean {
  const fill = (r: number, placed: number[]): boolean => {
    if (r === v.n) return true;
    if (placed.some((d) => v.row(d) === r)) return fill(r + 1, placed);
    for (let c = 0; c < v.n; c++) {
      const i = r * v.n + c;
      if (play.marks[i] === 0 && !placed.some((d) => v.blocks(d, i)) && fill(r + 1, [...placed, i])) return true;
    }
    return false;
  };
  return fill(0, dragons);
}

/** The numbered dragons of a "what if" with no cross-outs between them: each is forced, and after the last the dead end has no open square. */
function judgePlayOut(v: View, h: Hint, supposed: number, forced: number[]): string[] {
  const why = h.why;
  if (!why) return [];
  const { kind, index } = why.deadEnd;
  const inDead = (i: number): boolean => (kind === 'row' ? v.row(i) : kind === 'col' ? v.col(i) : v.area(i)) === index;
  const faults: string[] = [];
  const dragons = [...v.dragons, supposed];
  for (const [k, f] of forced.entries()) {
    const open = v.openWith(dragons);
    const alone = [v.row, v.col, v.area].some((key) => v.cells.filter((i) => key(i) === key(f) && open(i)).length === 1);
    if (!open(f) || !alone) faults.push(`numbered dragon ${k + 1} is not forced by the ones before it`);
    dragons.push(f);
  }
  if (why.forcedTotal === why.forcedShown) {
    if (dragons.some(inDead)) faults.push('the dead end already has a dragon');
    if (v.cells.some((i) => inDead(i) && v.openWith(dragons)(i))) faults.push('the dead end still has an open square');
  } else if (why.forcedShown !== 4) faults.push('shows fewer than four of many forced dragons');
  return faults;
}

/** A "what if" (reach or chain): the picture matches the sentence, and a dragon on the square really is impossible. */
function judgeWhatIf(v: View, play: Play, h: Hint): string[] {
  const why = h.why;
  const x = h.cells[0] as number;
  if (h.cells.length !== 1 || !why) return ['what if: needs one square and its evidence'];
  const hl = h.highlight;
  const ghosts = hl.ghosts ?? [];
  const faults: string[] = [];
  if (ghosts[0]?.cell !== x || ghosts.some((g, order) => g.order !== order)) faults.push('the imagined dragons are not drawn in order from the supposed square');
  if (ghosts.length - 1 !== why.forcedShown) faults.push('the numbers drawn differ from the sentence');
  const lit = why.deadEnd.kind === 'row' ? hl.rows : why.deadEnd.kind === 'col' ? hl.cols : hl.regions;
  if (!hl.deadEnd || lit.length !== 1 || lit[0] !== why.deadEnd.index || hl.rows.length + hl.cols.length + hl.regions.length !== 1) faults.push('the dead end is not the one line lit');
  if (h.speaker !== v.area(x)) faults.push('wrong speaker');
  if (h.textKey === 'hint.reach.why' && why.forcedTotal !== 0) faults.push('a reach with forced dragons');
  if (!h.textKey.includes('.quiet.')) faults.push(...judgePlayOut(v, h, x, ghosts.slice(1).map((g) => g.cell)));
  if (canFinish(v, play, [...v.dragons, x])) faults.push('a dragon on the square is still possible');
  return faults;
}

/** Everything wrong with a hint on this board, in words; an empty list means the hint is true and useful. */
export function hintFaults(play: Play, h: Hint): string[] {
  const v = viewOf(play);
  if (h.cells.length === 0) return ['points at no square'];
  if (h.kind === 'fixMark') {
    const cell = h.cells[0] as number;
    return play.marks[cell] === CLAW && v.isSolution(cell) && h.speaker === v.area(cell) ? [] : ['fixMark: not a scratch on a real dragon square'];
  }
  if (h.kind === 'fallback') return ['fell back to the old hint'];
  const faults: string[] = [];
  const open = v.openWith(v.dragons);
  if (h.cells.some((i) => !open(i))) faults.push('points at a square that is already marked or ruled out');
  if (new Set(h.cells).size !== h.cells.length) faults.push('names a square twice');
  if (h.placement ? h.cells.length !== 1 || !v.isSolution(h.cells[0] as number) : h.cells.some(v.isSolution)) faults.push('WRONG: the move is not part of the solution');
  const single = /^hint\.single\.(row|col|area)$/.exec(h.textKey);
  const lines = /^hint\.(line|set)\.(row|col)\.(colors|lines)$/.exec(h.textKey);
  if (single) faults.push(...judgeSingle(v, h, single[1] as string));
  else if (lines) faults.push(...judgeLines(v, h, lines[1] as string, lines[2] as string, lines[3] as string));
  else if (h.textKey === 'hint.reach.why' || /^hint\.chain\.(quiet\.)?(0|1|2|many)$/.test(h.textKey)) faults.push(...judgeWhatIf(v, play, h));
  else faults.push(`unknown sentence ${h.textKey}`);
  return faults;
}

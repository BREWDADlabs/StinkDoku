// The coach for levels 1-3: there are no walkthrough cards, the game itself teaches. The coach picks
// the one square to point at and the line to say, from the board as it stands. Three beats:
//   level 1: rows and columns   level 2: colored areas   level 3: no touching, and scratching out
// The tutorial boards are solved by singles, so the next dragon to place is always a solution square.
import { CLAW, DRAGON, EMPTY, markOf, type Play } from './board';

/**
 * place / scratch / clear point at one square: double-tap it for a dragon, tap it once to scratch it out, or tap it
 * once to take a scratch off. A tip is a line for the whole board (tutorial levels 4 to 10).
 */
export type CoachKind = 'place' | 'scratch' | 'clear' | 'tip';

export interface CoachStep {
  kind: CoachKind;
  /** The square to point at, or -1 for a tip. */
  cell: number;
  /** Key into the strings table. */
  textKey: string;
}

/**
 * The green dragon grows up through the ten tutorial levels, two levels a stage: egg (1), hatchling (2), young (3), teen (4),
 * adult (5). After the tutorial it is the adult.
 */
export function companionStage(level: number | null | undefined): 1 | 2 | 3 | 4 | 5 {
  if (level === null || level === undefined || level < 1 || level > 10) return 5;
  return Math.ceil(level / 2) as 1 | 2 | 3 | 4 | 5;
}

/** Levels 1 to 3: the coach points at one square at a time. */
export const isCoachLevel = (level: number | null | undefined): boolean => level === 1 || level === 2 || level === 3;
/** Tutorial levels 4 to 10 have a tip line but no square to point at. */
export const isTipLevel = (level: number | null | undefined): boolean => typeof level === 'number' && level >= 4 && level <= 10;

/**
 * An empty square that touches a placed dragon at a corner, to show what "no touching" means. The best example is a
 * square that nothing else rules out (no dragon in its row, its column or its area), so touching is the only reason
 * it is out; failing that, any corner square outside the dragon's own area.
 */
function touchingSquare(play: Play): number | null {
  const { n, regions, solution } = play.puzzle;
  const dragons = play.marks.flatMap((m, i) => (m === DRAGON ? [i] : []));
  const rowOf = (i: number): number => Math.floor(i / n);
  const atCorner = (d: number, i: number): boolean => Math.abs(rowOf(d) - rowOf(i)) === 1 && Math.abs((d % n) - (i % n)) === 1;
  const shares = (d: number, i: number): boolean => rowOf(d) === rowOf(i) || d % n === i % n || regions[d] === regions[i];
  let fallback: number | null = null;
  for (let i = 0; i < n * n; i++) {
    if (markOf(play, i) !== EMPTY || solution[rowOf(i)] === i % n) continue;
    if (!dragons.some((d) => atCorner(d, i) && regions[d] !== regions[i])) continue;
    if (!dragons.some((d) => shares(d, i))) return i;
    fallback ??= i;
  }
  return fallback;
}

/** The lines of levels 1 and 2, one per dragon, so none is said twice; the third explains the dots that have appeared by then. */
const ROW_TIPS = ['coach.rows', 'coach.rowsNext', 'coach.dots', 'coach.rowsMore'];
const COLOR_TIPS = ['coach.colors', 'coach.colorsNext', 'coach.dots', 'coach.colorsMore'];
const turn = (tips: readonly string[], placed: number, play: Play): string => (placed >= play.puzzle.n - 1 ? 'coach.rowsLast' : (tips[Math.min(placed, tips.length - 1)] as string));

/** The next solution square without a dragon, top row first. */
function nextDragon(play: Play): number | null {
  const { n, solution } = play.puzzle;
  for (let row = 0; row < n; row++) {
    const cell = row * n + (solution[row] as number);
    if (markOf(play, cell) !== DRAGON) return cell;
  }
  return null;
}

/** What the coach says and points at now, or null when the level is done, lost, or not a coached level. */
export function coachStep(level: number | null, play: Play): CoachStep | null {
  if (play.done || play.lost) return null;
  if (isTipLevel(level)) return { kind: 'tip', cell: -1, textKey: `coach.tip${level}` };
  if (!isCoachLevel(level)) return null;
  const placed = play.marks.filter((m) => m === DRAGON).length;
  if (level === 3 && placed >= 1 && !play.marks.some((m) => m === CLAW)) {
    const cell = touchingSquare(play);
    if (cell !== null) return { kind: 'scratch', cell, textKey: 'coach.touch' };
  }
  const cell = nextDragon(play);
  if (cell === null) return null;
  // A scratch on the square the next dragon belongs on: a double-tap there only takes the scratch off and puts it
  // back, so the learner would be stuck. Say so, and have the scratch cleared first.
  if (markOf(play, cell) === CLAW) return { kind: 'clear', cell, textKey: 'coach.clear' };
  const scratched = play.marks.some((m) => m === CLAW);
  const text =
    level === 1 ? turn(ROW_TIPS, placed, play) : level === 2 ? turn(COLOR_TIPS, placed, play) : placed === 0 ? 'coach.rows' : scratched ? 'coach.scratched' : 'coach.rowsNext';
  return { kind: 'place', cell, textKey: text };
}

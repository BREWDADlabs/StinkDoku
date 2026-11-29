// Teaching hints. A hint never places a dragon. It points at the squares that matter and
// names the trick. Order: (1) a claw sitting on a solution cell -> fixMark; (2) the solver's next
// deduction from the board as the player has it -> step; (3) the solver is stuck (only on old unfair
// boards) -> the old hint -> fallback.
// The sentence says what really forces the move: which kind of line (row, column or color), which way a
// line or set works, and which line a "what if" runs dry. hintText.ts turns the key and the evidence into words.
import { CLAW, DRAGON, markOf, type Play } from './board';
import { legacyPickHint } from './hintsLegacy';
import { nextStep, type Because, type DeadEnd, type Step, type Technique } from './solver';

export const MAX_HINTS = 3;

export const hintsLeft = (used: unknown): number => Math.max(0, MAX_HINTS - (Number(used) || 0));

/** What a "what if" hint's sentence is built from: how many forced dragons the board numbers, how many were forced in all, the dead end. */
export interface ChainWhy {
  forcedShown: number;
  forcedTotal: number;
  deadEnd: DeadEnd;
}

/** An imagined dragon a chain hint draws on the board: order 0 is the supposed square ("?"); 1, 2, 3... are the dragons it forces, in order. */
export interface HintGhost {
  cell: number;
  order: number;
}

/** What a hint lights on the board. A chain hint also says its one line is the dead end, and carries the imagined dragons. */
export interface HintHighlight extends Because {
  deadEnd?: boolean;
  ghosts?: HintGhost[];
}

export interface Hint {
  kind: 'fixMark' | 'step' | 'fallback';
  /** Cells to point at: the dragon square, the squares to cross out, or the claw to clear. */
  cells: number[];
  /** Rows, columns, colours and cells to highlight; on a chain hint also the dead end and the imagined dragons. */
  highlight: HintHighlight;
  technique?: Technique;
  /**
   * Key into the strings table: hint.single.row/col/area, hint.line.row/col.colors/lines, hint.set.row/col.colors/lines,
   * hint.reach.why, hint.chain.0/1/2/many, hint.chain.quiet.0/1/2/many, hint.fixMark, hint.fallback. (A hint kept from an
   * older version may still carry hint.single, hint.line, hint.reach, hint.set or hint.chain.)
   */
  textKey: string;
  /** Only on a "what if" hint (reach or chain): the evidence its sentence is built from (the screen turns it into words). */
  why?: ChainWhy;
  /** Only on a set hint: how many colors (and lines) the set has. */
  count?: number;
  /** The colored area the sentence is about; its dragon says the line above the hint. */
  speaker?: number;
  /** Old-style reason text; only set for 'fallback'. */
  reason?: string;
  /** True for a step that places a dragon (the player still places it). */
  placement?: boolean;
}

const isSolution = (play: Play, cell: number): boolean => {
  const { n, solution } = play.puzzle;
  return solution[Math.floor(cell / n)] === cell % n;
};

function fixMarkHint(play: Play): Hint | null {
  const { n, regions } = play.puzzle;
  for (let cell = 0; cell < n * n; cell++) {
    if (markOf(play, cell) === CLAW && isSolution(play, cell)) {
      const row = Math.floor(cell / n);
      const col = cell % n;
      return {
        kind: 'fixMark',
        cells: [cell],
        highlight: { rows: [row], cols: [col], regions: [regions[cell] as number], cells: [cell] },
        textKey: 'hint.fixMark',
        speaker: regions[cell] as number,
      };
    }
  }
  return null;
}

/** Cells the player already knows are out: claw-marked, or blocked by a placed dragon. */
function knownCells(play: Play, dragons: number[]): boolean[] {
  const { n, regions } = play.puzzle;
  const known = Array<boolean>(n * n).fill(false);
  for (let i = 0; i < n * n; i++) {
    if (markOf(play, i) !== 0) known[i] = true;
    for (const d of dragons) {
      const near = Math.abs(Math.floor(d / n) - Math.floor(i / n)) <= 1 && Math.abs((d % n) - (i % n)) <= 1;
      if (Math.floor(d / n) === Math.floor(i / n) || d % n === i % n || regions[d] === regions[i] || near) known[i] = true;
    }
  }
  return known;
}

/** The sentence variant for how many dragons the supposition forced; "quiet" when cross-outs were needed between them. */
const chainKey = (forcedTotal: number, quiet: number): string => `hint.chain.${quiet > 0 ? 'quiet.' : ''}${forcedTotal > 2 ? 'many' : forcedTotal}`;

/** What a "what if" hint lights: the row, column or colour that runs out (the dead end), the supposed square (the ringed cell) and the dragons it forces, numbered in order. */
function chainHighlight(supposed: number, forced: number[], { kind, index }: DeadEnd): HintHighlight {
  const ghosts = [supposed, ...forced].map((cell, order) => ({ cell, order }));
  return { rows: kind === 'row' ? [index] : [], cols: kind === 'col' ? [index] : [], regions: kind === 'region' ? [index] : [], cells: [supposed], deadEnd: true, ghosts };
}

/** The words a line or set sentence needs: rows or columns, and which side is shut in the other. */
const lineKey = (step: Step): string => `hint.${step.technique}.${step.because.rows.length > 0 ? 'row' : 'col'}.${step.owner ?? 'colors'}`;

function stepHint(step: Step, known: boolean[], regions: number[]): Hint {
  const cells = step.place !== null ? [step.place] : step.eliminate.filter((c) => !known[c]);
  const base = { kind: 'step' as const, cells, technique: step.technique, placement: step.place !== null, speaker: regions[cells[0] ?? 0] as number };
  const { because } = step;
  if (step.chain) {
    const { supposed, forced, forcedTotal, deadEnd, quiet } = step.chain;
    const why = { forcedShown: forced.length, forcedTotal, deadEnd };
    return { ...base, highlight: chainHighlight(supposed, forced, deadEnd), textKey: chainKey(forcedTotal, quiet), why };
  }
  if (step.technique === 'reach' && step.starved) {
    // A reach is a "what if" that dies at once: the same picture as a chain with no forced dragons.
    const cell = cells[0] as number;
    return { ...base, highlight: chainHighlight(cell, [], step.starved), textKey: 'hint.reach.why', why: { forcedShown: 0, forcedTotal: 0, deadEnd: step.starved } };
  }
  if (step.technique === 'single') {
    const line = because.rows.length > 0 ? 'row' : because.cols.length > 0 ? 'col' : 'area';
    return { ...base, highlight: because, textKey: `hint.single.${line}` };
  }
  // A line or a set is about its colors, so one of their dragons speaks, not the dragon of a crossed-out square.
  const speaker = because.regions[0] ?? base.speaker;
  return { ...base, speaker, highlight: because, textKey: lineKey(step), ...(step.technique === 'set' ? { count: because.regions.length } : {}) };
}

export function pickHint(play: Play): Hint | null {
  const fix = fixMarkHint(play);
  if (fix) return fix;
  const { n, regions, solution } = play.puzzle;
  const dragons: number[] = [];
  for (let i = 0; i < n * n; i++) if (markOf(play, i) === DRAGON) dragons.push(i);
  const known = knownCells(play, dragons);
  const step = nextStep(n, regions, dragons, known);
  if (step) {
    return stepHint(step, known, regions);
  }
  const old = legacyPickHint({ n, regions, solution, marks: play.marks });
  if (!old) return null;
  return {
    kind: 'fallback',
    cells: [old.index],
    highlight: { rows: [], cols: [], regions: [], cells: [old.index] },
    textKey: 'hint.fallback',
    reason: old.reason,
    speaker: regions[old.index] as number,
  };
}

// What a board change means to the player: the events that sounds, haptics, toasts and effects react to.
// Pure: it compares the play before and after an action. A wrong dragon says WHY when the reason can be seen on
// the board (touching, same row, same column, same color); otherwise the generic line is used.
import { CLAW, DRAGON, EMPTY, markOf, type Play } from './board';

export type WrongReason = 'touch' | 'row' | 'col' | 'color';

export type FeedbackEvent =
  | { type: 'placed'; index: number }
  /** A row, a column and an area all just got their dragon: the cells to pulse. */
  | { type: 'lineDone'; index: number; cells: number[] }
  | { type: 'wrong'; index: number; reason: WrongReason | null; slot: number }
  /** `swipe`: the claws came from a swipe, whose per-square ticks were already given while the finger moved. */
  | { type: 'claw'; swipe?: true }
  | { type: 'erase'; swipe?: true }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'hint' }
  | { type: 'win' }
  /** 45 seconds with no play: a dragon yawns (a campaign or daily board, no hint open). */
  | { type: 'yawn' }
  | { type: 'lost' };

function dragons(play: Play): number[] {
  const out: number[] = [];
  play.marks.forEach((m, i) => {
    if (m === DRAGON) out.push(i);
  });
  return out;
}

/** Why a dragon on `index` is wrong, when a placed dragon makes the reason visible. Touching comes first. */
export function wrongReason(play: Play, index: number): WrongReason | null {
  const { n, regions } = play.puzzle;
  const r = Math.floor(index / n);
  const c = index % n;
  const placed = dragons(play);
  if (placed.some((d) => Math.abs(Math.floor(d / n) - r) <= 1 && Math.abs((d % n) - c) <= 1)) return 'touch';
  if (placed.some((d) => Math.floor(d / n) === r)) return 'row';
  if (placed.some((d) => d % n === c)) return 'col';
  if (placed.some((d) => regions[d] === regions[index])) return 'color';
  return null;
}

/** The placed dragons that make a dragon on `index` wrong for `reason` (never `index` itself); empty without a reason. */
export function clashCells(play: Play, index: number, reason: WrongReason | null): number[] {
  if (!reason) return [];
  const { n, regions } = play.puzzle;
  const r = Math.floor(index / n);
  const c = index % n;
  const clashes = (d: number): boolean => {
    if (reason === 'touch') return Math.abs(Math.floor(d / n) - r) <= 1 && Math.abs((d % n) - c) <= 1;
    if (reason === 'row') return Math.floor(d / n) === r;
    if (reason === 'col') return d % n === c;
    return regions[d] === regions[index];
  };
  return dragons(play).filter((d) => d !== index && clashes(d));
}

/** The cells of the row, column and area that a dragon on `index` completes. */
export function lineCells(play: Play, index: number): number[] {
  const { n, regions } = play.puzzle;
  const r = Math.floor(index / n);
  const c = index % n;
  const cells = new Set<number>();
  for (let k = 0; k < n * n; k++) {
    if (Math.floor(k / n) === r || k % n === c || regions[k] === regions[index]) cells.add(k);
  }
  return [...cells];
}

/** The events for a change from `prev` to `next`. `cell` is the cell the player acted on, if any. */
export function diffPlay(prev: Play, next: Play, cell?: number, kind?: 'undo' | 'redo' | 'swipe'): FeedbackEvent[] {
  const out: FeedbackEvent[] = [];
  if (kind === 'undo' || kind === 'redo') return [{ type: kind }];
  const swipe = kind === 'swipe' ? ({ swipe: true } as const) : {};
  if ((next.puffs < prev.puffs || (next.wrongs ?? 0) > (prev.wrongs ?? 0)) && cell !== undefined) {
    out.push({ type: 'wrong', index: cell, reason: wrongReason(prev, cell), slot: next.puzzle.regions[cell] as number });
    if (next.lost) out.push({ type: 'lost' });
    return out;
  }
  let claws = 0;
  let erased = 0;
  next.marks.forEach((m, i) => {
    const before = markOf(prev, i);
    if (m === DRAGON && before !== DRAGON) {
      out.push({ type: 'placed', index: i });
      out.push({ type: 'lineDone', index: i, cells: lineCells(next, i) });
    } else if (m === CLAW && before === EMPTY) claws++;
    else if (m === EMPTY && before === CLAW) erased++;
  });
  if (claws > 0) out.push({ type: 'claw', ...swipe });
  else if (erased > 0 && out.length === 0) out.push({ type: 'erase', ...swipe });
  if (next.done && !prev.done) out.push({ type: 'win' });
  if (next.hintsUsed > prev.hintsUsed) out.push({ type: 'hint' });
  return out;
}

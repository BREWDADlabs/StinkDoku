// Reading and writing a game in progress inside the campaign save. Levels live in save.levels[level]; dailies in
// save.daily[date]. The entry's field names (hearts, elapsed, ...) are part of the save format and must not change.
import { DRAGON, START_PUFFS, createPlay, isWon, type Mark, type Play } from '../../core/board';
import { restoreState, shouldPersist, type Mode, type SavedEntry } from '../../core/pause';
import type { Puzzle } from '../../core/puzzle';
import type { SaveV2, SavedLevel } from '../../platform/saveTypes';
import { samePuzzle } from '../../core/levels';

/** The part of the save a mode's games live in, or null for modes that are not saved there (race, head-to-head). */
export function tableOf(mode: Mode): 'levels' | 'daily' | null {
  return mode === 'campaign' ? 'levels' : mode === 'daily' ? 'daily' : null;
}

/** The key of a game inside its table: the level number or the daily's date. */
export function keyOf(mode: Mode, level: number | null, date: string | null): string | null {
  return mode === 'daily' ? date : mode === 'campaign' && level !== null ? String(level) : null;
}

/** A saved board with all its squares (some saves keep only the size; those are matched by size and by their marks). */
const fullBoard = (p: Puzzle | undefined): p is Puzzle => Boolean(p && Array.isArray(p.regions) && p.regions.length === p.n * p.n && Array.isArray(p.solution) && p.solution.length === p.n);

/** Saved marks that can stand on this board: a full board of empty, scratch and dragon, with every dragon on a real dragon square. */
function marksFit(puzzle: Puzzle, marks: readonly number[]): boolean {
  const { n, solution } = puzzle;
  return marks.length === n * n && marks.every((m, i) => m === 0 || m === 1 || (m === DRAGON && solution[Math.floor(i / n)] === i % n));
}

/** A saved count read back as a whole number from `min` to `max`; anything else (a damaged save) gives `fallback`. */
const whole = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;

/**
 * The play to start from a saved entry. A lost game closed earlier comes back as a fresh try. A saved game whose board
 * is not this board (the level's board changed in an update) is not put back: its marks would sit on the wrong squares.
 * Some saves keep only the board's size, so the marks are checked too: a dragon on a square that is not a dragon square
 * of this board means the save is of another board, and the level starts fresh.
 * A second wind already taken stays taken, even after the app was closed, and so does a wrong dragon that relaxed play
 * let off: that try stays relaxed (one flame at most) even when the setting was switched off before it is finished.
 */
export function restorePlay(puzzle: Puzzle, saved: SavedLevel | undefined): Play {
  if (saved && !saved.done && fullBoard(saved.puzzle) && !samePuzzle(saved.puzzle, puzzle)) return createPlay(puzzle, START_PUFFS);
  const st = restoreState(saved as SavedEntry | undefined, puzzle.n);
  const hearts = whole(st.hearts, 0, START_PUFFS, START_PUFFS);
  const lostEarlier = hearts <= 0;
  const base = createPlay(puzzle, lostEarlier ? START_PUFFS : hearts);
  if (lostEarlier || st.replay) return base;
  if (!marksFit(puzzle, st.marks)) return createPlay(puzzle, START_PUFFS); // another board's game: nothing of it carries over
  const marks = [...st.marks] as Mark[];
  // Every dragon is down but the win was never counted (the app died in that instant): the last dragon comes off, so
  // placing it again finishes the level properly. A board left complete and unfinished could never be won.
  const last = (puzzle.n - 1) * puzzle.n + (puzzle.solution[puzzle.n - 1] as number);
  if (isWon({ ...base, marks })) marks[last] = 0;
  const letOff = whole(saved?.letOff, 0, Number.MAX_SAFE_INTEGER, 0);
  return {
    ...base,
    marks,
    hintsUsed: whole(st.hintsUsed, 0, Number.MAX_SAFE_INTEGER, 0),
    elapsedMs: (typeof st.elapsed === 'number' && Number.isFinite(st.elapsed) && st.elapsed > 0 ? st.elapsed : 0) * 1000,
    secondWindUsed: saved?.secondWind === true,
    ...(letOff > 0 ? { relaxed: true, wrongs: letOff } : {}),
  };
}

/** The save with this game's in-progress entry written, or null when nothing should be written. */
export function withProgress(save: SaveV2, mode: Mode, key: string, play: Play, elapsedMs: number): SaveV2 | null {
  const table = tableOf(mode);
  if (!table || play.done) return null;
  const existing = save[table][key];
  if (!shouldPersist(existing as SavedEntry | undefined)) return null; // a replay never overwrites the saved result
  const entry: SavedLevel = {
    ...existing,
    puzzle: play.puzzle,
    marks: [...play.marks],
    hearts: play.puffs,
    hintsUsed: play.hintsUsed,
    elapsed: Math.floor(elapsedMs / 1000),
    done: false,
  };
  if (play.secondWindUsed) entry.secondWind = true;
  else delete entry.secondWind; // a fresh try after a loss starts without it
  // Wrong dragons that relaxed play let off in this try. Kept, so switching relaxed play off and coming back does not
  // turn a try with forgiven mistakes into a three-flame win. A fresh try starts without it.
  if (play.relaxed && (play.wrongs ?? 0) > 0) entry.letOff = play.wrongs;
  else delete entry.letOff;
  return { ...save, [table]: { ...save[table], [key]: entry } };
}

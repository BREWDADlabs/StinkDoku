// Pause view and resume rules. Pure.
// Race keeps running on the server clock, head-to-head has no pause (Forfeit instead), a finished game
// shows its result, and a lost game keeps the board visible behind the "out of puff" sheet.

export type Mode = 'campaign' | 'daily' | 'race' | 'h2h';

export const NO_PAUSE_MODES: readonly Mode[] = ['race', 'h2h'];

export interface PauseView {
  hasGame: boolean;
  paused: boolean;
  completed: boolean;
  hearts: number;
  mode: Mode | undefined;
}

/** Should the board be covered right now? */
export function isPausedView({ hasGame, paused, completed, hearts, mode }: PauseView): boolean {
  return Boolean(hasGame && paused && !completed && hearts > 0 && !(mode && NO_PAUSE_MODES.includes(mode)));
}

/** Modes whose clock the app may pause itself (background, hidden tab). Race stays on server time. */
export function autoPausable(mode: Mode | undefined): boolean {
  return mode === 'campaign' || mode === 'daily';
}

/** A board that runs for this long without a touch pauses itself (the player has walked away). */
export const IDLE_PAUSE_MS = 10 * 60 * 1000;

/** A saved level or daily entry, as it is stored in the device save. */
export interface SavedEntry {
  done?: boolean;
  stars?: number;
  seconds?: number | null;
  marks?: number[];
  puzzle?: { n?: number };
  hearts?: number;
  hintsUsed?: number;
  elapsed?: number;
}

export interface RestoredState {
  marks: number[];
  hearts: number;
  hintsUsed: number;
  elapsed: number;
  completed: boolean;
  replay: boolean;
}

/**
 * State to start a single-player game from a saved entry. A level that is already DONE has no saved marks:
 * it starts again as a replay (fresh marks, full puff, clock at 0) and its saved result stays untouched.
 * An unfinished save resumes exactly where it was.
 */
export function restoreState(saved: SavedEntry | null | undefined, n: number): RestoredState {
  const replay = Boolean(saved && saved.done);
  const blank = (): number[] => Array<number>(n * n).fill(0);
  if (!saved || replay) return { marks: blank(), hearts: 3, hintsUsed: 0, elapsed: 0, completed: false, replay };
  const ok = Array.isArray(saved.marks) && saved.puzzle?.n === n;
  return {
    marks: ok ? [...(saved.marks as number[])] : blank(),
    hearts: saved.hearts ?? 3,
    hintsUsed: saved.hintsUsed || 0,
    elapsed: saved.elapsed || 0,
    completed: false,
    replay,
  };
}

/** A replay of a finished level must never overwrite its saved result with an in-progress entry. */
export const shouldPersist = (saved: SavedEntry | null | undefined): boolean => !(saved && saved.done);

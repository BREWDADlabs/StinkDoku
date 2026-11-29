// Pause view. While a single-player game is paused the board is covered by a
// "Paused, tap to resume" button and the timer blinks red. Pure so it can be unit-tested.
//
// Race keeps running on the server clock (pausing would hide nothing that matters), head-to-head
// has no pause (Forfeit instead), a finished game shows its result, and a lost game keeps the
// board visible behind the "out of puff" modal.

export const NO_PAUSE_MODES = ['race', 'h2h'];

/** Should the board be covered right now? */
export function isPausedView({ hasGame, paused, completed, hearts, mode }) {
  return Boolean(hasGame && paused && !completed && hearts > 0 && !NO_PAUSE_MODES.includes(mode));
}

/** Modes whose clock the app may pause itself (background, hidden tab). Race stays on server time. */
export function autoPausable(mode) {
  return mode === 'campaign' || mode === 'daily';
}

/**
 * State to start a single-player game from a saved entry (build 11 fix: "Resume" did nothing).
 *
 * A level or daily that is already DONE has no saved marks. It used to reopen as `completed`, i.e. an
 * empty, locked board with a Resume button that could never do anything. A finished level now simply
 * starts again (a replay): fresh marks, full puff, clock at 0, and the saved result (done/stars/seconds)
 * is kept untouched (see {@link shouldPersist}). An unfinished save resumes exactly as before.
 */
export function restoreState(saved, n) {
  const replay = Boolean(saved && saved.done);
  const blank = () => Array(n * n).fill(0);
  if (!saved || replay) return { marks: blank(), hearts: 3, hintsUsed: 0, elapsed: 0, completed: false, replay };
  const ok = Array.isArray(saved.marks) && saved.puzzle?.n === n;
  return {
    marks: ok ? [...saved.marks] : blank(),
    hearts: saved.hearts ?? 3,
    hintsUsed: saved.hintsUsed || 0,
    elapsed: saved.elapsed || 0,
    completed: false,
    replay,
  };
}

/** A replay of a finished level must never overwrite its saved result with an in-progress entry. */
export const shouldPersist = saved => !(saved && saved.done);

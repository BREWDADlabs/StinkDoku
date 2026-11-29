// Starting campaign levels through the puzzle source: the board comes from the generator worker (or the
// same thread when Workers are not available), and the next level is prepared while this one is played.
import { lessonsTaughtBy } from '../core/lessons';
import { levelPuzzle } from '../core/levels';
import { TUTORIAL_LEVELS } from '../core/numbering';
import { solve } from '../core/solver';
import { createPuzzleSource, type PuzzleSource } from '../platform/gen';
import type { GameStore } from './store/types';

let source: PuzzleSource | null = null;

/** The one puzzle source. Boot gives it the saved attempts for levels past 1000. */
export function puzzleSource(): PuzzleSource {
  source ??= createPuzzleSource();
  return source;
}

export function setPuzzleSource(s: PuzzleSource | null): void {
  source?.dispose();
  source = s;
}

/** Starts a campaign level and prepares the one after it. A board that is not ready yet is awaited (the page stays responsive). */
export function startCampaign(store: GameStore, level: number): Promise<void> {
  // The same level is still on the table (the player went Home and came back): carry on with it as it is, so the undo
  // history stays and a second wind already taken is not handed out again.
  const held = store.play.peek();
  if (held && !held.done && !held.lost && store.mode.peek() === 'campaign' && store.level.peek() === level) {
    store.resume();
    return Promise.resolve();
  }
  const src = puzzleSource();
  const start = (puzzle: Parameters<GameStore['startPlay']>[0]['puzzle']): void => {
    store.startPlay({ mode: 'campaign', puzzle, level });
    src.prepare(level + 1);
  };
  const now = src.puzzleNow(level);
  if (now) {
    start(now);
    return Promise.resolve();
  }
  return src.puzzle(level).then(start);
}

/**
 * Skips the tutorial: opens the level shown as "Level 1" and starts it. The lessons the tutorial levels would have
 * opened count as done, so the player goes straight to the board. The tutorial and the lessons stay replayable.
 */
export function skipTutorialAndPlay(store: GameStore): Promise<void> {
  const taught = lessonsTaughtBy(TUTORIAL_LEVELS, (level) => {
    const p = levelPuzzle(level);
    return Math.min(3, solve(p.n, p.regions).tier);
  });
  store.updateExtras((e) => ({ ...e, lessons: [...new Set([...e.lessons, ...taught])] }));
  return startCampaign(store, store.skipTutorial());
}

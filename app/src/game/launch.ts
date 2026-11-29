// What the app opens into: a brand-new install starts the first-run flow and everyone else lands on Home. An unfinished
// game is reported as 'resume'; the app still opens on Home, where the big button offers to resume it.
import { needsFirstRun, type Reader } from '../core/firstrun';
import type { SaveV2, SavedLevel } from '../platform/saveTypes';
import { inTutorial } from '../core/numbering';
import { isPracticeBoard } from '../core/practice';

export type Launch =
  | { kind: 'resume'; mode: 'campaign'; level: number }
  | { kind: 'resume'; mode: 'daily'; date: string }
  | { kind: 'firstRun' }
  /** A game set aside for a friend match was put back (the app was closed during the match). Decided in boot, not here. */
  | { kind: 'parked' }
  | { kind: 'home' };

/** A saved entry that was started and not finished. */
function inProgress(e: SavedLevel | undefined): boolean {
  if (!e || e.done || !e.puzzle || !Array.isArray(e.marks)) return false;
  return e.marks.some((m) => m !== 0) || (e.elapsed ?? 0) > 0 || (e.hintsUsed ?? 0) > 0;
}

/** A board the player has moved on from: out of puff (it can only be started again), or a tutorial board left behind by skipping the tutorial. */
function abandoned(save: SaveV2, level: number): boolean {
  const e = save.levels[level];
  return (e?.hearts ?? 1) <= 0 || (inTutorial(level) && !inTutorial(save.unlocked));
}

/**
 * The unfinished game Home offers to resume: the highest unfinished level, else today's unfinished practice. A daily
 * entry on another board (an older app saved the day's own board there) is not offered: practice starts fresh.
 */
export function resumeTarget(save: SaveV2, today: string): Extract<Launch, { kind: 'resume' }> | null {
  const levels = Object.keys(save.levels)
    .map(Number)
    .filter((n) => Number.isInteger(n) && inProgress(save.levels[n]) && !abandoned(save, n))
    .sort((a, b) => b - a);
  const level = levels[0];
  if (level !== undefined) return { kind: 'resume', mode: 'campaign', level };
  const practice = save.daily[today];
  return inProgress(practice) && isPracticeBoard(practice?.puzzle) ? { kind: 'resume', mode: 'daily', date: today } : null;
}

export function decideLaunch(save: SaveV2, read: Reader, today: string): Launch {
  return resumeTarget(save, today) ?? (needsFirstRun(read) ? { kind: 'firstRun' } : { kind: 'home' });
}

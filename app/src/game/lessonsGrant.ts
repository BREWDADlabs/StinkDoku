// A save can hold finished levels and no lessons at all: it was last played on a version of the game without Dragon
// School. Such a player does not get the lessons forced on them: they count as having learned the techniques, and can
// replay any lesson from the school screen.
import { LESSONS } from '../core/lessons';
import { levelsWon } from '../core/stats';
import type { GameStore } from './store/types';

/** How many finished levels make a player a veteran (levels 1-3 are coached, so a few more is enough). */
const VETERAN_LEVELS = 4;

// The techniques such a save has already met in play (tiers 1 to 3). Chain levels only exist together with Dragon
// School, so nobody has played one without it: its lesson stays open and a veteran meets it once, at their first chain
// level (the tier 4 lesson gate).
const KNOWN_LESSONS = LESSONS.filter((l) => l.tier <= 3).map((l) => l.id);

/** Marks the pre-chain lessons done for a veteran who has none recorded. Returns whether it did. */
export function grantVeteranLessons(store: GameStore): boolean {
  if (store.extras.peek().lessons.length > 0 || levelsWon(store.save.peek().levels) < VETERAN_LEVELS) return false;
  store.updateExtras((e) => ({ ...e, lessons: [...KNOWN_LESSONS] }));
  return true;
}

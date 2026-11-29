// Milestone levels. These levels get the full win ceremony: the very first level,
// the last tutorial level, the last level of each board size (stored 25, 60, 105, 160) and every 25th level as the
// player sees them numbered (Level 25, 50, 75...; see numbering.ts).
import { TUTORIAL_LEVELS, shownNumber } from './numbering';
import { levelSize } from './puzzle';

const MILESTONE_EVERY = 25;

export const isMilestoneLevel = (level: unknown): boolean =>
  typeof level === 'number' &&
  Number.isInteger(level) &&
  level >= 1 &&
  (level === 1 ||
    level === TUTORIAL_LEVELS ||
    (level > TUTORIAL_LEVELS && shownNumber(level) % MILESTONE_EVERY === 0) ||
    levelSize(level) !== levelSize(level + 1));

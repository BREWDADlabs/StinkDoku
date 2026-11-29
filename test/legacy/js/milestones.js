// Milestone levels. Kept in its own file on purpose: index.html must never import a NEW name from
// a module that older service workers already have cached, or returning web players get a dead board for one launch
// (new page + old cached module = link error). A new file is always fetched from the network.
import { levelSize } from '../../../src/shared/puzzle.js';

/**
 * Levels that get the full win ceremony (green's cheer, fly-in and kick before the picture reveal, about 8 s).
 * Every other win goes straight to the picture reveal. Milestones: the first level, the last level of each board
 * size (25, 60, 105, 160) and every 25th level, which includes 250 and keeps going in the endless levels.
 */
export const MILESTONE_EVERY = 25;
export const isMilestoneLevel = level => Number.isInteger(level) && level >= 1
  && (level === 1 || level % MILESTONE_EVERY === 0 || levelSize(level) !== levelSize(level + 1));

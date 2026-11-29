// Dragon School lessons: one small fixed board per technique. Each board needs exactly its technique and
// nothing harder (checked by test with the solver). A lesson opens before the first level that needs a technique
// the player has not learned yet; every lesson can be replayed from the school screen.
import type { Puzzle } from './puzzle';
import type { Technique } from './solver';

export interface Lesson extends Puzzle {
  id: Technique;
  /** The hardest technique this board needs, as solve().tier. */
  tier: number;
}

export const LESSONS: readonly Lesson[] = [
  { id: 'single', tier: 0, n: 5, regions: [2, 0, 0, 0, 0, 2, 2, 1, 3, 3, 2, 4, 4, 4, 3, 2, 4, 3, 3, 3, 2, 4, 4, 4, 4], solution: [4, 2, 0, 3, 1] },
  { id: 'line', tier: 1, n: 4, regions: [0, 0, 0, 0, 1, 0, 1, 0, 1, 1, 1, 2, 3, 3, 3, 2], solution: [2, 0, 3, 1] },
  { id: 'reach', tier: 2, n: 4, regions: [1, 1, 0, 0, 1, 1, 2, 2, 1, 1, 3, 2, 3, 3, 3, 2], solution: [2, 0, 3, 1] },
  { id: 'set', tier: 3, n: 5, regions: [1, 2, 2, 0, 0, 1, 1, 2, 0, 0, 4, 4, 2, 3, 3, 4, 4, 3, 3, 3, 4, 4, 3, 3, 3], solution: [3, 0, 2, 4, 1] },
  { id: 'chain', tier: 4, n: 5, regions: [0, 0, 0, 2, 2, 0, 1, 1, 1, 2, 3, 2, 2, 2, 2, 3, 3, 3, 4, 4, 3, 3, 4, 4, 4], solution: [0, 2, 4, 1, 3] },
];

export function lessonById(id: string): Lesson | undefined {
  return LESSONS.find((l) => l.id === id);
}

/** Levels 1-3 are taught by the coach, so no lesson opens before them. */
export const FIRST_LESSON_LEVEL = 4;

/**
 * The first lesson a level needs that the player has not done, or null. A level of tier `tier` needs every
 * technique up to that tier.
 */
export function lessonDue(level: number, tier: number, done: readonly string[]): Lesson | null {
  if (level < FIRST_LESSON_LEVEL) return null;
  return LESSONS.find((l) => l.tier <= tier && !done.includes(l.id)) ?? null;
}

/**
 * The lessons a player meets by playing levels up to `lastLevel`: every lesson whose technique one of those levels
 * needs. `tierOf` gives a level's tier (the hardest technique it needs). Used when the tutorial is skipped, so the
 * player is not walked through the lessons the tutorial would have taught; harder lessons still open later.
 */
export function lessonsTaughtBy(lastLevel: number, tierOf: (level: number) => number): string[] {
  let top = -1;
  for (let level = FIRST_LESSON_LEVEL; level <= lastLevel; level++) top = Math.max(top, tierOf(level));
  return LESSONS.filter((l) => l.tier <= top).map((l) => l.id);
}

export function withLesson(done: readonly string[], id: string): string[] {
  return done.includes(id) ? [...done] : [...done, id];
}

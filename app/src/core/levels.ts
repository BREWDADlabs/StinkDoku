// Campaign levels. Levels 1-3 are hand-made 5x5 tutorial
// boards. Levels 4-250 are generated boards chosen offline (campaignTable.ts): levelPuzzle() is one
// generate() with the stored attempt. Levels 251-3250 are chosen offline too (campaignTable2.ts,
// which also stores each board's chain-step count), and past that the endless 9x9 boards ship attempt 0
// (chain makes it solvable by logic nearly always).
import { CAMPAIGN2_ATTEMPTS, CAMPAIGN2_CHAIN, CAMPAIGN2_FIRST, CAMPAIGN2_LAST } from './campaignTable2';
import { CAMPAIGN_ATTEMPTS, CAMPAIGN_FIRST, CAMPAIGN_LAST, CAMPAIGN_SCORES } from './campaignTable';
import { generate, levelSize, type Puzzle } from './puzzle';
import { hashString } from './rng';
import { rateLogic } from './solver';

const fromRows = (rows: string): number[] => rows.split('/').flatMap((r) => [...r].map(Number));

export interface TutorialLevel extends Puzzle {
  tip: string;
}

export const TUTORIAL: readonly TutorialLevel[] = [
  {
    n: 5,
    regions: fromRows('20000/22133/24443/24333/24444'),
    solution: [4, 2, 0, 3, 1],
    tip: 'Tip: every row and every column gets exactly one dragon.',
  },
  {
    n: 5,
    regions: fromRows('31100/31110/33320/34400/44444'),
    solution: [4, 1, 3, 0, 2],
    tip: 'Tip: every colored area gets exactly one dragon too.',
  },
  {
    n: 5,
    regions: fromRows('00000/20103/22203/24433/24433'),
    solution: [4, 2, 0, 3, 1],
    tip: 'Tip: dragons can’t touch, not even at the corners.',
  },
];

export const isTutorialLevel = (level: number): boolean => level >= 1 && level <= TUTORIAL.length;

/** Losses on one level before the "Skip this level" button appears. */
export const SKIP_AFTER_LOSSES = 2;

/** Tutorial levels 1-3 never offer a skip; other levels do after SKIP_AFTER_LOSSES losses. */
export const canSkipLevel = (level: number, losses: number): boolean =>
  !isTutorialLevel(level) && losses >= SKIP_AFTER_LOSSES;

export const tutorialTip = (level: number): string | null =>
  level >= 1 && level <= TUTORIAL.length ? (TUTORIAL[level - 1]?.tip ?? null) : null;

export const GRADED_UNTIL = CAMPAIGN_LAST;

/** Hardest technique a graded level may need: 2 (no sets) up to level 32, 3 after. Never guessing. */
export const levelMaxTier = (level: number): number => (level <= 32 ? 2 : 3);

/** Audit limits for a level: its technique tier and the score of the shipped board. */
export function levelCap(level: number): { maxTier: number; maxScore: number } {
  if (level >= CAMPAIGN_FIRST && level <= CAMPAIGN_LAST) {
    return { maxTier: levelMaxTier(level), maxScore: CAMPAIGN_SCORES[level - CAMPAIGN_FIRST] ?? Infinity };
  }
  return { maxTier: 4, maxScore: Infinity };
}

/** Chain steps the second campaign table stores for a level (base 36, one char per level; 0 outside it). */
const chainSteps = (level: number): number => parseInt(CAMPAIGN2_CHAIN[level - CAMPAIGN2_FIRST] ?? '0', 36) || 0;

/**
 * The hardest technique a level may need: levelMaxTier for the first campaign; for a level of the second
 * campaign straight from the table (chain exactly when its stored chain count is over zero, so a
 * chain-free level caps at sets); past the tables the endless boards may need chain, so the cap is 4.
 */
export function levelTier(level: number): number {
  if (level >= CAMPAIGN2_FIRST && level <= CAMPAIGN2_LAST) return chainSteps(level) > 0 ? 4 : 3;
  if (level > CAMPAIGN2_LAST) return 4;
  return levelMaxTier(level);
}

export const seedFor = (level: number, k: number): number =>
  hashString(k === 0 ? 'level-' + level : 'level-' + level + '#' + k);

/** Attempt (salt) used for a level; 0 outside the graded table. */
export const attemptFor = (level: number): number =>
  level >= CAMPAIGN_FIRST && level <= CAMPAIGN_LAST ? (CAMPAIGN_ATTEMPTS[level - CAMPAIGN_FIRST] ?? 0) | 0 : 0;

const runtimeAttempts = new Map<number, number>();

/** Past the table: the lowest attempt 0..31 whose board is solvable by logic, found at run time and remembered. */
function searchAttempt(level: number): number {
  const known = runtimeAttempts.get(level);
  if (known !== undefined) return known;
  let found = 0;
  for (let k = 0; k < 32; k++) {
    const p = generate(levelSize(level), seedFor(level, k));
    if (rateLogic(p.n, p.regions).solved) {
      found = k;
      break;
    }
  }
  runtimeAttempts.set(level, found);
  return found;
}

/**
 * Attempt (salt) for the board shipped for a level. 1-250: the old table (boards unchanged).
 * 251-3250: campaignTable2 (every board solvable by logic). Past 3250: searched at run time.
 */
export function fairAttemptFor(level: number): number {
  if (level <= CAMPAIGN_LAST) return attemptFor(level);
  if (level <= CAMPAIGN2_LAST) return CAMPAIGN2_ATTEMPTS[level - CAMPAIGN2_FIRST] ?? 0;
  return searchAttempt(level);
}

/** Remembers a known attempt for a level past 1000 (from the saved extras), so the search is not repeated. */
export function rememberAttempt(level: number, attempt: number): void {
  runtimeAttempts.set(level, attempt);
}

/** The board for a level with a given attempt (the tutorial boards ignore it). Used by the generator worker. */
export function levelPuzzleAttempt(level: number, attempt: number): Puzzle {
  const t = isTutorialLevel(level) ? TUTORIAL[level - 1] : undefined;
  if (t) return { n: t.n, regions: t.regions.slice(), solution: t.solution.slice() };
  return generate(levelSize(level), seedFor(level, attempt));
}

/** The puzzle for a campaign level. Deterministic. Levels above 250 are fair boards (never a guess). */
export function levelPuzzle(level: number): Puzzle {
  const t = isTutorialLevel(level) ? TUTORIAL[level - 1] : undefined;
  if (t) return { n: t.n, regions: t.regions.slice(), solution: t.solution.slice() };
  return generate(levelSize(level), seedFor(level, fairAttemptFor(level)));
}

/** True when a saved in-progress puzzle is the same board as the one now generated for the level. */
export function samePuzzle(a: Partial<Puzzle> | null | undefined, b: Partial<Puzzle> | null | undefined): boolean {
  return Boolean(
    a &&
      b &&
      a.n === b.n &&
      Array.isArray(a.regions) &&
      Array.isArray(a.solution) &&
      Array.isArray(b.regions) &&
      Array.isArray(b.solution) &&
      a.regions.join() === b.regions.join() &&
      a.solution.join() === b.solution.join(),
  );
}

// The daily puzzle. There are two boards a day, both made from the date alone, so every device and the server agree.
//
// The practice board is made on the phone (it works offline). To 2026-11-30 it is a 6x6 board, generate(6,
// hashString(date)); from DAILY_V2_FROM it is the first board for the date that logic alone can solve, sized by the
// weekday. Apps already installed make it this way, so it must never change for a date: test/fixtures/shipped-boards.json.
//
// The race board is made on the server and sent to the phone, so it can improve without a new app. From
// RACE_GRADED_FROM it is graded (see gradedDaily) and is never the same board as that day's practice: a player who
// practices first has not already seen the race. Before that date the race is the practice board, as it always was.
import { generate, type Puzzle } from './puzzle';
import { hashString } from './rng';
import { rateLogic } from './solver';

/** The first date (YYYY-MM-DD, UTC) of the fair daily. Before it, and for days already stored, nothing changes. */
export const DAILY_V2_FROM: string | null = '2026-12-01';

/** The first date of the graded race board. A day the server has already stored keeps its board. */
export const RACE_GRADED_FROM: string | null = '2026-12-01';

/**
 * The first date the practice board is graded too; null = never. Apps already installed do not know this date, so
 * set it only to a day by which every player has an app that does, or two phones would show different practice boards.
 */
export const PRACTICE_GRADED_FROM: string | null = null;

/** Board size by weekday (UTC): Mon-Tue 6, Wed-Thu 7, Fri-Sat 8, Sun 9. */
export function dailySize(date: string): number {
  const day = new Date(date + 'T12:00:00Z').getUTCDay(); // 0 = Sunday
  if (day === 0) return 9;
  if (day <= 2) return 6;
  return day <= 4 ? 7 : 8;
}

const MAX_ATTEMPTS = 200;

/** The lowest attempt k of hashString(date + '#' + k) whose board is solvable by logic alone (never a guess). */
export function fairDaily(date: string): Puzzle {
  const n = dailySize(date);
  for (let k = 0; k < MAX_ATTEMPTS; k++) {
    const puzzle = generate(n, hashString(date + '#' + k));
    if (rateLogic(puzzle.n, puzzle.regions).solved) return puzzle;
  }
  throw new Error('no logic-solvable daily found for ' + date);
}

/**
 * The solver's score a graded board must fall in, lowest and highest, by weekday (UTC, Sunday first). The week climbs
 * in pairs: the first day of each size is the gentler half of that size's boards, the second day the harder half,
 * and Sunday's big board is always from the harder half. The limits are the 10th, 45th, 50th and 85th points of the
 * scores of boards that need no "what if" step, measured over 6,000 boards of each size (3,000 for 9x9), so about one
 * board in four fits each day.
 */
export const GRADE_BAND: readonly (readonly [number, number])[] = [
  [64, 96], // Sunday 9x9
  [20, 43], // Monday 6x6
  [46, 70], // Tuesday 6x6
  [24, 49], // Wednesday 7x7
  [52, 79], // Thursday 7x7
  [30, 56], // Friday 8x8
  [60, 88], // Saturday 8x8
];

/** True when a board fits the date's grade: no "what if" (chain) step anywhere, and a score inside the day's band. */
export function inGrade(date: string, puzzle: Puzzle): boolean {
  const rate = rateLogic(puzzle.n, puzzle.regions);
  const [low, high] = GRADE_BAND[new Date(date + 'T12:00:00Z').getUTCDay()] as readonly [number, number];
  return rate.solved && rate.uses.chain === 0 && rate.score >= low && rate.score <= high;
}

/** The areas as a shape, whatever their numbers: two boards with the same shape are the same puzzle in other colors. */
export function boardShape(regions: readonly number[]): string {
  const seen: number[] = [];
  return regions.map((r) => (seen.includes(r) ? seen.indexOf(r) : seen.push(r) - 1)).join(',');
}

/**
 * The graded board for a date: the lowest attempt k of hashString(date + '#' + kind + '#' + k) that fits the date's
 * grade and is not `avoid` (the day's other board). A race decided by a long "what if" is a race of luck, and one
 * decided by a board with no thinking in it is a race of thumbs; the grade keeps out both.
 */
export function gradedDaily(date: string, kind: 'race' | 'practice', avoid?: Puzzle): Puzzle {
  const n = dailySize(date);
  const taken = avoid && avoid.n === n ? boardShape(avoid.regions) : null;
  for (let k = 0; k < MAX_ATTEMPTS; k++) {
    const puzzle = generate(n, hashString(date + '#' + kind + '#' + k));
    if (inGrade(date, puzzle) && boardShape(puzzle.regions) !== taken) return puzzle;
  }
  throw new Error('no graded daily found for ' + date);
}

/**
 * The practice board for a date. `from` is DAILY_V2_FROM and `gradedFrom` is PRACTICE_GRADED_FROM (parameters so
 * tests can try each switch).
 */
export function dailyPuzzle(date: string, from: string | null = DAILY_V2_FROM, gradedFrom: string | null = PRACTICE_GRADED_FROM): Puzzle {
  if (gradedFrom !== null && date >= gradedFrom) return gradedDaily(date, 'practice');
  return from !== null && date >= from ? fairDaily(date) : generate(6, hashString(date));
}

/** How the race board was made: 1 is the practice board of its day, 2 is the graded race board. Stored with the board. */
export type RaceEngine = 1 | 2;

/** The race board for a date and the engine that made it. `from` is RACE_GRADED_FROM (a parameter so tests can try it). */
export function raceDaily(date: string, from: string | null = RACE_GRADED_FROM): { puzzle: Puzzle; engine: RaceEngine } {
  if (from === null || date < from) return { puzzle: dailyPuzzle(date), engine: 1 };
  return { puzzle: gradedDaily(date, 'race', dailyPuzzle(date)), engine: 2 };
}

interface DailySave {
  streak: number;
  lastDaily: string;
  daily: Record<string, { done?: boolean; stars?: number } | undefined>;
  race: Record<string, { done?: boolean } | undefined>;
  raceResult?: { date?: string } | null;
}

const dayBefore = (date: string): string => {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** The streak that still counts: today's or yesterday's win keeps it alive, anything older is 0. */
export function liveStreak(save: Pick<DailySave, 'streak' | 'lastDaily'>, today: string): number {
  if (!save.streak || !save.lastDaily) return 0;
  return save.lastDaily === today || save.lastDaily === dayBefore(today) ? save.streak : 0;
}

/** Finished days for the calendar: the practice daily's flames, or true for a finished race. */
export function playedDays(save: Pick<DailySave, 'daily' | 'race'>): Record<string, number | boolean> {
  const played: Record<string, number | boolean> = {};
  for (const [d, e] of Object.entries(save.daily)) if (e?.done) played[d] = e.stars || true;
  for (const [d, e] of Object.entries(save.race)) if (e?.done) played[d] ||= true;
  return played;
}

/** Today's date when today's daily (practice or race) is already finished, else null. The reminder skips such a day. */
export function dailyDoneDate(save: DailySave, today: string): string | null {
  if (save.raceResult?.date === today) return today;
  return save.daily[today]?.done ? today : null;
}

/** "Nov 17" for a calendar date. */
export function dailyLabel(date: string): string {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "17:00" to [17, 0]; anything unreadable gives the 17:00 default. */
export function reminderParts(time: string | null | undefined): [number, number] {
  const [h, m] = String(time || '17:00').split(':').map(Number);
  return [Number.isFinite(h) ? (h as number) : 17, Number.isFinite(m) ? (m as number) : 0];
}

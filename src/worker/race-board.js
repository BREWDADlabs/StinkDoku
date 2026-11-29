// Looks up the race board of a date in the table made ahead of time (raceBoards.js, written by
// tools/make-race-table.mjs). It reads the table and nothing else: no generator, no solver, so the cost is the same
// tiny amount for every date and fits in any request.
import { RACE_TABLE, RACE_TABLE_FIRST } from './raceBoards.js';

const DAY_MS = 86_400_000;
const FIRST_MS = Date.parse(RACE_TABLE_FIRST + 'T00:00:00Z');

/** The race board of a date (YYYY-MM-DD) and the engine that made it, or null for a date the table does not hold. */
export function storedRaceBoard(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const index = Math.round((Date.parse(date + 'T00:00:00Z') - FIRST_MS) / DAY_MS);
  const text = Number.isInteger(index) && index >= 0 ? RACE_TABLE[index] : undefined;
  if (!text) return null;
  const [regions, solution] = text.split('|');
  return { puzzle: { n: solution.length, regions: Array.from(regions, Number), solution: Array.from(solution, Number) }, engine: 2 };
}

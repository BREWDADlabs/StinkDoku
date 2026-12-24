// Which Daily Race can be carried on. A race belongs to the day it started on, and the server takes its result up to 24 hours
// after the start, so a race left over midnight UTC can still be resumed (src/worker/daily-resume.js hands out its token and board).
import { todayUTC } from '../../core/puzzle';
import type { SaveV2 } from '../../platform/saveTypes';

const DAY_MS = 86_400_000;
const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** True when the save holds a race for that day that was started and not finished. */
export function raceWaiting(save: SaveV2, date: string): boolean {
  const stored = save.race[date];
  return Boolean(stored && !stored.done);
}

/**
 * The day of the race that can be carried on: today's if one was started and not finished, else yesterday's when it was
 * started before midnight UTC and the server still takes its result (up to 24 hours after the start, less a margin for
 * the clock). Null when there is none.
 */
export function waitingRaceDate(save: SaveV2, now: number = Date.now()): string | null {
  const today = todayUTC();
  if (raceWaiting(save, today)) return today;
  const yesterday = utcDay(Date.parse(`${today}T00:00:00Z`) - DAY_MS);
  const stored = save.race[yesterday];
  if (!stored || !raceWaiting(save, yesterday) || typeof stored.startedAt !== 'number') return null;
  const elapsed = now + (Number(stored.serverOffset) || 0) - stored.startedAt;
  return elapsed < DAY_MS - 5 * 60_000 ? yesterday : null;
}

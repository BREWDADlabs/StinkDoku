// The daily race streak: how a finished race moves it, and what it is worth today. Days are UTC dates (YYYY-MM-DD).

const dayBefore = (date) => new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The streak once a race for `date` is accepted: one more when the last race was the day before `date`, else it
 * starts again at 1. `date` is the race's own day, which is not always the day the result arrives: a race started just
 * before midnight UTC and finished just after still belongs to the day it started, and must carry the streak on.
 * A race for a day at or before the last one counted changes nothing (that day is already in the streak).
 */
export function streakAfter(streak, lastDaily, date) {
  if (lastDaily && lastDaily >= date) return { streak, lastDaily };
  return { streak: lastDaily === dayBefore(date) ? streak + 1 : 1, lastDaily: date };
}

/**
 * The streak that still counts on `today`: the stored number while the last race was today or yesterday, else 0.
 * The stored number only changes when a race is finished, so after a missed day it is out of date until the next race.
 */
export function liveStreak(streak, lastDaily, today) {
  return lastDaily && lastDaily >= dayBefore(today) ? Number(streak || 0) : 0;
}

// Daily calendar: one calendar month at a time, Monday first (calendarMonth); calendarDays is the older
// five-week window, kept for its tests. Pure — dates are 'YYYY-MM-DD' (UTC, like the daily puzzle itself).

const DAY = 86_400_000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const ms = date => Date.parse(date + 'T12:00:00Z');

/**
 * @param {string} today  'YYYY-MM-DD'
 * @param {Record<string, number|boolean>} played  date -> stars (or true) for days played
 * @param {number} [weeks]
 * @returns {{date:string, day:number, state:'played'|'today'|'missed'|'blank'|'future', stars:number}[]}
 *   state: played; today (not played yet); missed (a past day after the first ever play);
 *   blank (a past day before the first play — nothing to "miss"); future (rest of this week).
 */
export function calendarDays(today, played, weeks = 5) {
  const t = ms(today);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  const start = t - dow * DAY - (weeks - 1) * 7 * DAY;
  const dates = Object.keys(played || {}).filter(d => played[d]).sort();
  const first = dates[0] || null;
  const out = [];
  for (let i = 0; i < weeks * 7; i++) {
    const date = iso(start + i * DAY);
    const entry = played ? played[date] : undefined;
    let state;
    if (entry) state = 'played';
    else if (date === today) state = 'today';
    else if (date > today) state = 'future';
    else state = first && date > first ? 'missed' : 'blank';
    out.push({ date, day: Number(date.slice(8)), state, stars: typeof entry === 'number' ? entry : 0 });
  }
  return out;
}

/**
 * Time left until the next daily puzzle (UTC midnight), for the Daily screen.
 * @param {number} nowMs epoch ms
 * @returns {{ms:number, label:string, resetAt:Date}} label like "3h 12m" or "8m"
 */
export function untilNextDaily(nowMs) {
  const d = new Date(nowMs);
  const resetAt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
  const left = Math.max(0, resetAt.getTime() - nowMs);
  const mins = Math.ceil(left / 60_000);
  const h = Math.floor(mins / 60), m = mins % 60;
  return { ms: left, label: h > 0 ? `${h}h ${m}m` : `${m}m`, resetAt };
}

export const MAX_MONTHS_BACK = 12;

/**
 * One calendar month for the Daily screen.
 * @param {string} today 'YYYY-MM-DD'
 * @param {Record<string, number|boolean>} played date -> stars (or true)
 * @param {number} [offset] 0 = this month, -1 = last month ... (never above 0, never below -MAX_MONTHS_BACK)
 * @returns {{title:string, offset:number, canPrev:boolean, canNext:boolean, cells:object[]}}
 *   cells start with `pad` entries (days of the previous month that fill the first row), then one entry per day
 *   with the same states as calendarDays (played / today / missed / blank / future).
 */
export function calendarMonth(today, played, offset = 0) {
  const off = Math.max(-MAX_MONTHS_BACK, Math.min(0, Math.trunc(Number(offset)) || 0));
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1 + off;
  const first = new Date(Date.UTC(y, m, 1, 12));
  const count = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
  const pad = (first.getUTCDay() + 6) % 7;
  const dates = Object.keys(played || {}).filter(d => played[d]).sort();
  const firstPlay = dates[0] || null;
  const cells = Array.from({ length: pad }, () => ({ state: 'pad', date: '', day: 0, stars: 0 }));
  for (let d = 1; d <= count; d++) {
    const date = iso(Date.UTC(y, m, d, 12));
    const entry = played ? played[date] : undefined;
    let state;
    if (entry) state = 'played';
    else if (date === today) state = 'today';
    else if (date > today) state = 'future';
    else state = firstPlay && date > firstPlay ? 'missed' : 'blank';
    cells.push({ date, day: d, state, stars: typeof entry === 'number' ? entry : 0 });
  }
  const title = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { title, offset: off, canPrev: off > -MAX_MONTHS_BACK, canNext: off < 0, cells };
}

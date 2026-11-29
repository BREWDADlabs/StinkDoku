// Daily calendar: one month at a time, Monday first.
// Pure. Dates are 'YYYY-MM-DD' (UTC, like the daily puzzle itself).

const DAY = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const ms = (date: string): number => Date.parse(date + 'T12:00:00Z');

export type DayState = 'played' | 'today' | 'missed' | 'blank' | 'future';
export type Played = Record<string, number | boolean> | null | undefined;

export interface CalendarDay {
  date: string;
  day: number;
  state: DayState;
  stars: number;
}

export interface MonthCell {
  date: string;
  day: number;
  state: DayState | 'pad';
  stars: number;
}

function stateOf(date: string, today: string, entry: unknown, first: string | null): DayState {
  if (entry) return 'played';
  if (date === today) return 'today';
  if (date > today) return 'future';
  return first && date > first ? 'missed' : 'blank';
}

function firstPlayed(played: Played): string | null {
  const src = played ?? {};
  return Object.keys(src).filter((d) => src[d]).sort()[0] ?? null;
}

/** A window of whole weeks, Monday first, ending with this week. No screen shows it; the calendar on screen is calendarMonth. */
export function calendarDays(today: string, played: Played, weeks = 5): CalendarDay[] {
  const t = ms(today);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  const start = t - dow * DAY - (weeks - 1) * 7 * DAY;
  const first = firstPlayed(played);
  const out: CalendarDay[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    const date = iso(start + i * DAY);
    const entry = played ? played[date] : undefined;
    out.push({ date, day: Number(date.slice(8)), state: stateOf(date, today, entry, first), stars: typeof entry === 'number' ? entry : 0 });
  }
  return out;
}

/** Time left until the next daily puzzle (UTC midnight), with a label like "3h 12m" or "8m". */
export function untilNextDaily(nowMs: number): { ms: number; label: string; resetAt: Date } {
  const d = new Date(nowMs);
  const resetAt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
  const left = Math.max(0, resetAt.getTime() - nowMs);
  const mins = Math.ceil(left / 60_000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return { ms: left, label: h > 0 ? `${h}h ${m}m` : `${m}m`, resetAt };
}

/** How many months back the calendar can page. */
const MAX_MONTHS_BACK = 12;

/** One calendar month: `pad` blank cells first, then one entry per day. offset 0 = this month, -1 = last... */
export function calendarMonth(
  today: string,
  played: Played,
  offset: unknown = 0,
): { title: string; offset: number; canPrev: boolean; canNext: boolean; cells: MonthCell[] } {
  const off = Math.max(-MAX_MONTHS_BACK, Math.min(0, Math.trunc(Number(offset)) || 0));
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1 + off;
  const first = new Date(Date.UTC(y, m, 1, 12));
  const count = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
  const pad = (first.getUTCDay() + 6) % 7;
  const firstPlay = firstPlayed(played);
  const cells: MonthCell[] = Array.from({ length: pad }, () => ({ state: 'pad', date: '', day: 0, stars: 0 }));
  for (let d = 1; d <= count; d++) {
    const date = iso(Date.UTC(y, m, d, 12));
    const entry = played ? played[date] : undefined;
    cells.push({ date, day: d, state: stateOf(date, today, entry, firstPlay), stars: typeof entry === 'number' ? entry : 0 });
  }
  const title = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { title, offset: off, canPrev: off > -MAX_MONTHS_BACK, canNext: off < 0, cells };
}

import { describe, it, expect } from 'vitest';
import { calendarDays, calendarMonth, untilNextDaily } from './calendar';

// 2026-11-05 is a Thursday.
const TODAY = '2026-11-05';

describe('calendarDays', () => {
  it('is five Monday-first weeks ending with this week', () => {
    const days = calendarDays(TODAY, {});
    expect(days).toHaveLength(35);
    expect(new Date((days[0]?.date ?? '') + 'T12:00:00Z').getUTCDay()).toBe(1);
    expect(days[0]?.date).toBe('2026-10-05');
    expect(days[34]?.date).toBe('2026-11-08');
    expect(days.find(d => d.date === TODAY)?.state).toBe('today');
    expect(days[34]?.state).toBe('future');
  });
  it('marks played days with their stars', () => {
    const d = calendarDays(TODAY, { '2026-11-03': 3, '2026-11-04': true }).filter(x => x.state === 'played');
    expect(d.map(x => [x.date, x.stars])).toEqual([['2026-11-03', 3], ['2026-11-04', 0]]);
  });
  it('only counts missed days after the first play', () => {
    const days = calendarDays(TODAY, { '2026-11-01': 2, '2026-11-04': 1 });
    const state = (date: string) => days.find(x => x.date === date)?.state;
    expect(state('2026-10-20')).toBe('blank');
    expect(state('2026-11-02')).toBe('missed');
    expect(state('2026-11-03')).toBe('missed');
    expect(state('2026-11-04')).toBe('played');
  });
  it('shows today as played once it is', () => {
    expect(calendarDays(TODAY, { [TODAY]: 3 }).find(x => x.date === TODAY)?.state).toBe('played');
  });
});

describe('untilNextDaily', () => {
  const at = (iso: string) => Date.parse(iso);
  it('counts down to UTC midnight', () => {
    expect(untilNextDaily(at('2026-11-05T20:48:00Z')).label).toBe('3h 12m');
    expect(untilNextDaily(at('2026-11-05T23:52:00Z')).label).toBe('8m');
  });
  it('rounds a partial minute up and resets at the next UTC midnight', () => {
    const r = untilNextDaily(at('2026-11-05T23:59:30Z'));
    expect(r.label).toBe('1m');
    expect(r.resetAt.toISOString()).toBe('2026-11-06T00:00:00.000Z');
  });
  it('is a full day just after midnight', () => {
    expect(untilNextDaily(at('2026-11-06T00:00:00Z')).label).toBe('24h 0m');
  });
});

describe('calendarMonth', () => {
  it('shows one month, Monday first, padded to the first weekday, today marked', () => {
    const m = calendarMonth('2026-11-10', {});
    expect(m.title).toBe('November 2026');
    expect(m.cells.filter(c => c.state === 'pad')).toHaveLength(6); // 1 Nov 2026 is a Sunday
    expect(m.cells.filter(c => c.state !== 'pad')).toHaveLength(30);
    expect(m.cells.find(c => c.date === '2026-11-10')?.state).toBe('today');
    expect(m.cells.find(c => c.date === '2026-11-11')?.state).toBe('future');
    expect(m.canNext).toBe(false);
    expect(m.canPrev).toBe(true);
  });
  it('goes back a month, never forward, and stops after a year', () => {
    const p = calendarMonth('2026-11-10', { '2026-10-05': 3 }, -1);
    expect(p.title).toBe('October 2026');
    expect(p.canNext).toBe(true);
    expect(p.cells.find(c => c.date === '2026-10-05')?.state).toBe('played');
    expect(p.cells.find(c => c.date === '2026-10-06')?.state).toBe('missed');
    expect(calendarMonth('2026-11-10', {}, 5).offset).toBe(0);
    const old = calendarMonth('2026-11-10', {}, -99);
    expect(old.offset).toBe(-12);
    expect(old.canPrev).toBe(false);
  });
});

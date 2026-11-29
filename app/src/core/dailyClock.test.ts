// The Daily is the same board for everyone on the same UTC date, whatever the device's time zone, on the days the
// clocks change, and on both sides of midnight. Nothing here may read the local time zone.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { untilNextDaily } from './calendar';
import { dailyLabel, dailyPuzzle, dailySize, liveStreak } from './daily';
import { todayUTC } from './puzzle';
import { DAILY_V1_SPAN, DAILY_V2_SPAN, boardText, datesBetween } from './shipped';
import { recordRaceDay, recordWin, type WinSave } from './winning';

const frozen = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/shipped-boards.json'), 'utf8')) as { dailyV1: string[]; dailyV2: string[] };
const frozenBoard = (date: string): string | undefined => {
  const v1 = datesBetween(...DAILY_V1_SPAN).indexOf(date);
  return v1 >= 0 ? frozen.dailyV1[v1] : frozen.dailyV2[datesBetween(...DAILY_V2_SPAN).indexOf(date)];
};

// Far east, far west, a half-hour zone with a half-hour clock change, and zones whose clocks change on the dates below.
const ZONES = ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'Asia/Kathmandu', 'America/St_Johns'];
// The US falls back 2026-11-01 and springs forward 2027-03-14; Europe changes 2026-10-25 and 2027-03-28; Lord Howe 2027-04-04.
const DATES = ['2026-10-25', '2026-11-01', '2026-11-30', '2026-12-01', '2026-12-06', '2026-12-31', '2027-01-01', '2027-03-14', '2027-03-28', '2027-04-04', '2028-02-29'];
const startZone = process.env.TZ;

afterEach(() => {
  vi.useRealTimers();
  if (startZone === undefined) delete process.env.TZ;
  else process.env.TZ = startZone;
});

describe('the Daily does not depend on the device clock zone', () => {
  it('the test really changes the time zone', () => {
    const offsets = ZONES.map((zone) => {
      process.env.TZ = zone;
      return new Date(2026, 0, 1).getTimezoneOffset();
    });
    expect(new Set(offsets).size).toBeGreaterThan(5);
  });

  it('every zone gives the frozen board, the same size and the same label for a date', () => {
    for (const zone of ZONES) {
      process.env.TZ = zone;
      for (const date of DATES) {
        expect(boardText(dailyPuzzle(date)), `${zone} ${date}`).toBe(frozenBoard(date));
        expect(dailySize(date), `${zone} ${date}`).toBe([9, 6, 6, 7, 7, 8, 8][new Date(date + 'T00:00:00Z').getUTCDay()]);
      }
      expect(dailyLabel('2026-11-01'), zone).toBe('Nov 1');
      expect(datesBetween('2026-10-24', '2026-11-02'), zone).toHaveLength(10);
    }
  });

  it('today is the UTC date in every zone, to the last millisecond before midnight and the first after', () => {
    vi.useFakeTimers();
    for (const zone of ZONES) {
      process.env.TZ = zone;
      vi.setSystemTime(new Date('2026-11-01T23:59:59.999Z'));
      expect(todayUTC(), zone).toBe('2026-11-01');
      expect(untilNextDaily(Date.now()).resetAt.toISOString(), zone).toBe('2026-11-02T00:00:00.000Z');
      vi.setSystemTime(new Date('2026-11-02T00:00:00.000Z'));
      expect(todayUTC(), zone).toBe('2026-11-02');
      expect(untilNextDaily(Date.now()).resetAt.toISOString(), zone).toBe('2026-11-03T00:00:00.000Z');
    }
  });

  it('the streak counts UTC days in every zone, across a clock change, a month end and a leap day', () => {
    const start: WinSave = { unlocked: 1, levels: {}, daily: {}, streak: 0, lastDaily: '', stats: { stars: 0, wins: 0, games: 0, totalTime: 0, bestStreak: 0 } };
    const win = (save: WinSave, date: string): WinSave => recordRaceDay(save, date);
    for (const zone of ZONES) {
      process.env.TZ = zone;
      let save = start;
      for (const date of datesBetween('2026-10-24', '2026-11-02')) save = win(save, date);
      expect(save.streak, zone).toBe(10);
      for (const date of ['2028-02-28', '2028-02-29', '2028-03-01']) save = win(save, date);
      expect(save.streak, zone).toBe(3);
      expect(liveStreak(save, '2028-03-01'), zone).toBe(3);
      expect(liveStreak(save, '2028-03-02'), zone).toBe(3);
      expect(liveStreak(save, '2028-03-03'), zone).toBe(0);
    }
  });
});

describe('the Daily cannot be replayed for a longer streak', () => {
  const start: WinSave = { unlocked: 1, levels: {}, daily: {}, streak: 0, lastDaily: '', stats: { stars: 0, wins: 0, games: 0, totalTime: 0, bestStreak: 0 } };
  // The streak counts a finished Daily Race; practice records nothing.
  const win = (save: WinSave, date: string): WinSave => recordRaceDay(save, date);
  const practice = (save: WinSave, date: string): WinSave => recordWin(save, { mode: 'daily', level: null, date, puffs: 3, hintsUsed: 0, seconds: 60, n: 6 }).save;

  it('winning the same day again, however often, counts one day', () => {
    let save = win(start, '2026-12-01');
    for (let i = 0; i < 5; i++) save = win(save, '2026-12-01');
    expect(save.streak).toBe(1);
    expect(save.stats.bestStreak).toBe(1);
    save = win(save, '2026-12-02');
    for (let i = 0; i < 5; i++) save = win(save, '2026-12-02');
    expect(save.streak).toBe(2);
  });

  it('practice, however often, adds nothing, and an older day sent late does not add to the streak', () => {
    let save = win(start, '2026-12-01');
    for (let i = 0; i < 5; i++) save = practice(save, '2026-12-02');
    expect(save).toMatchObject({ streak: 1, lastDaily: '2026-12-01', daily: {} });
    save = win(win(save, '2026-12-02'), '2026-12-03');
    expect(save.streak).toBe(3);
    // A result for a day before the last counted day changes nothing.
    save = win(save, '2026-11-20');
    expect(save.streak).toBe(3);
    expect(save.stats.bestStreak).toBe(3);
  });
});

import { describe, expect, it } from 'vitest';
import { defaultSave } from '../platform/saveTypes';
import { recordRaceDay, recordWin, starsFor, type WinInput } from './winning';

const win = (o: Partial<WinInput> = {}): WinInput => ({ mode: 'campaign', level: 1, date: null, puffs: 3, hintsUsed: 0, seconds: 30, n: 5, ...o });

describe('flames', () => {
  it('3 for a clean win, 2 for two puffs and at most one hint, otherwise 1', () => {
    expect(starsFor(3, 0)).toBe(3);
    expect(starsFor(3, 1)).toBe(2);
    expect(starsFor(2, 0)).toBe(2);
    expect(starsFor(2, 1)).toBe(2);
    expect(starsFor(2, 2)).toBe(1);
    expect(starsFor(1, 0)).toBe(1);
    expect(starsFor(3, 3)).toBe(1);
  });
});

describe('a campaign win', () => {
  it('records the level, unlocks the next one and adds to the stats', () => {
    const { save, result } = recordWin(defaultSave(), win({ level: 1, seconds: 42, puffs: 2, hintsUsed: 1 }));
    expect(save.levels['1']).toEqual({ done: true, stars: 2, seconds: 42 });
    expect(save.unlocked).toBe(2);
    expect(save.stats).toMatchObject({ games: 1, stars: 2, totalTime: 42 });
    expect(result).toMatchObject({ stars: 2, seconds: 42, firstTime: true, recorded: true, newBestTime: false, previousBestSeconds: null });
  });

  it('a replay keeps the best flames and the fastest time, and never lowers an unlock', () => {
    const first = recordWin(defaultSave(), win({ level: 1, seconds: 40 })).save;
    const slowWorse = recordWin({ ...first, unlocked: 9 }, win({ level: 1, seconds: 55, puffs: 1 }));
    expect(slowWorse.save.levels['1']).toEqual({ done: true, stars: 3, seconds: 40 });
    expect(slowWorse.save.unlocked).toBe(9);
    expect(slowWorse.result).toMatchObject({ stars: 1, bestStars: 3, bestSeconds: 40, previousBestSeconds: 40, newBestTime: false, firstTime: false });
    const faster = recordWin(first, win({ level: 1, seconds: 31 }));
    expect(faster.save.levels['1']?.seconds).toBe(31);
    expect(faster.result.newBestTime).toBe(true);
  });

  it('the par line compares with the board size', () => {
    expect(recordWin(defaultSave(), win({ seconds: 39 })).result).toMatchObject({ par: 40, underPar: true });
    expect(recordWin(defaultSave(), win({ seconds: 41 })).result.underPar).toBe(false);
  });

  it('a tester jump above the unlocked level is never recorded', () => {
    const before = defaultSave();
    const { save, result } = recordWin(before, win({ level: 50 }));
    expect(save).toBe(before);
    expect(result.recorded).toBe(false);
  });
});

describe('a practice win (mode daily)', () => {
  const practice = (date: string, seconds = 60): WinInput => win({ mode: 'daily', level: null, date, seconds, n: 6 });

  it('records nothing: no stats, no calendar day, no streak', () => {
    const before = defaultSave();
    before.streak = 4;
    before.lastDaily = '2026-11-16';
    before.stats = { ...before.stats, games: 7, stars: 15, totalTime: 400, bestStreak: 4 };
    before.daily['2026-11-16'] = { done: true, stars: 2, seconds: 80 };
    const snapshot = structuredClone(before);
    const { save, result } = recordWin(before, practice('2026-11-17'));
    expect(save).toEqual(snapshot);
    expect(result.recorded).toBe(false);
    expect(result).toMatchObject({ stars: 3, seconds: 60 });
  });

  it('a practice win on the day after a win does not grow the streak', () => {
    const s = defaultSave();
    s.streak = 6;
    s.lastDaily = '2026-11-16';
    expect(recordWin(s, practice('2026-11-17')).save).toMatchObject({ streak: 6, lastDaily: '2026-11-16' });
  });
});

describe('a finished Daily Race counts the streak', () => {
  it('the first race starts a streak and marks the day', () => {
    const s = recordRaceDay(defaultSave(), '2026-11-17');
    expect(s).toMatchObject({ streak: 1, lastDaily: '2026-11-17' });
    expect(s.stats.bestStreak).toBe(1);
  });

  it('the next day adds to the streak; a gap starts again; best streak is kept', () => {
    let s = recordRaceDay(defaultSave(), '2026-11-15');
    s = recordRaceDay(s, '2026-11-16');
    s = recordRaceDay(s, '2026-11-17');
    expect(s.streak).toBe(3);
    expect(s.stats.bestStreak).toBe(3);
    s = recordRaceDay(s, '2026-11-20');
    expect(s.streak).toBe(1);
    expect(s.stats.bestStreak).toBe(3);
  });

  it('counts once per UTC day: a second result for the same day changes nothing', () => {
    const once = recordRaceDay(defaultSave(), '2026-11-17');
    expect(recordRaceDay(once, '2026-11-17')).toBe(once);
  });

  it('a streak built on practice days (an older app) carries on when a race is finished the next day', () => {
    const s = defaultSave();
    s.streak = 12;
    s.lastDaily = '2026-11-27';
    s.stats = { ...s.stats, bestStreak: 12 };
    const next = recordRaceDay(s, '2026-11-28');
    expect(next).toMatchObject({ streak: 13, lastDaily: '2026-11-28' });
    expect(next.stats.bestStreak).toBe(13);
  });

  it('a result for a day older than the last counted day (sent late) leaves the streak alone', () => {
    const s = recordRaceDay(recordRaceDay(defaultSave(), '2026-11-16'), '2026-11-17');
    expect(recordRaceDay(s, '2026-11-15')).toBe(s);
  });

  it('touches only the streak: stats other than the best streak, levels and the calendar stay', () => {
    const s = defaultSave();
    s.stats = { ...s.stats, games: 3, stars: 9, totalTime: 100 };
    const next = recordRaceDay(s, '2026-11-17');
    expect(next.stats).toEqual({ ...s.stats, bestStreak: 1 });
    expect(next.daily).toEqual({});
    expect(next.levels).toEqual({});
  });
});

describe('the streak a Daily Race result brings back from the server', () => {
  const fresh = { ...defaultSave(), streak: 0, lastDaily: '' };
  it('a device that missed days played on another linked device shows the real streak, and the best streak follows', () => {
    const phone = recordRaceDay({ ...fresh, streak: 1, lastDaily: '2026-12-10' }, '2026-12-17', 7);
    expect([phone.streak, phone.lastDaily, phone.stats.bestStreak]).toEqual([7, '2026-12-17', 7]);
  });
  it('without a server number it counts as before', () => {
    expect(recordRaceDay({ ...fresh, streak: 4, lastDaily: '2026-12-16' }, '2026-12-17').streak).toBe(5);
    expect(recordRaceDay(fresh, '2026-12-17').streak).toBe(1);
  });
  it('never lowers a streak (the server counts only races it took)', () => {
    expect(recordRaceDay({ ...fresh, streak: 9, lastDaily: '2026-12-16' }, '2026-12-17', 2).streak).toBe(10);
  });
  it('a result for the day already counted can still raise the streak, never lower it, and a result for an earlier day changes nothing', () => {
    expect(recordRaceDay({ ...fresh, streak: 1, lastDaily: '2026-12-17' }, '2026-12-17', 7).streak).toBe(7);
    expect(recordRaceDay({ ...fresh, streak: 8, lastDaily: '2026-12-17' }, '2026-12-17', 3).streak).toBe(8);
    const old = { ...fresh, streak: 8, lastDaily: '2026-12-17' };
    expect(recordRaceDay(old, '2026-12-10', 20)).toBe(old);
  });
});

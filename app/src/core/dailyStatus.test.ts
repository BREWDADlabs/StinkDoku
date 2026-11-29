import { describe, expect, it } from 'vitest';
import { dailyDoneDate, dailyLabel, liveStreak, playedDays, reminderParts } from './daily';

const save = (over: object = {}) => ({ streak: 0, lastDaily: '', daily: {}, race: {}, raceResult: null, ...over });

describe('daily status', () => {
  it('keeps the streak alive for today or yesterday only', () => {
    expect(liveStreak({ streak: 4, lastDaily: '2026-11-17' }, '2026-11-17')).toBe(4);
    expect(liveStreak({ streak: 4, lastDaily: '2026-11-16' }, '2026-11-17')).toBe(4);
    expect(liveStreak({ streak: 4, lastDaily: '2026-11-15' }, '2026-11-17')).toBe(0);
    expect(liveStreak({ streak: 0, lastDaily: '2026-11-17' }, '2026-11-17')).toBe(0);
    expect(liveStreak({ streak: 3, lastDaily: '' }, '2026-11-17')).toBe(0);
    expect(liveStreak({ streak: 2, lastDaily: '2026-12-31' }, '2027-01-01')).toBe(2);
  });
  it('lists finished days from practice (with flames) and race', () => {
    const played = playedDays(save({ daily: { '2026-11-10': { done: true, stars: 3 }, '2026-11-11': { done: false }, '2026-11-12': { done: true } }, race: { '2026-11-12': { done: true }, '2026-11-13': { done: true }, '2026-11-14': { done: false } } }));
    expect(played).toEqual({ '2026-11-10': 3, '2026-11-12': true, '2026-11-13': true });
  });
  it('knows when today is finished, by practice or by race result', () => {
    expect(dailyDoneDate(save(), '2026-11-17')).toBeNull();
    expect(dailyDoneDate(save({ daily: { '2026-11-17': { done: true } } }), '2026-11-17')).toBe('2026-11-17');
    expect(dailyDoneDate(save({ raceResult: { date: '2026-11-17' } }), '2026-11-17')).toBe('2026-11-17');
    expect(dailyDoneDate(save({ raceResult: { date: '2026-11-16' } }), '2026-11-17')).toBeNull();
  });
  it('labels dates and reads reminder times', () => {
    expect(dailyLabel('2026-11-17')).toBe('Nov 17');
    expect(reminderParts('09:30')).toEqual([9, 30]);
    expect(reminderParts('')).toEqual([17, 0]);
    expect(reminderParts('x:y')).toEqual([17, 0]);
  });
});

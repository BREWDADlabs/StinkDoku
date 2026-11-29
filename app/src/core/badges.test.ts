import { describe, expect, it } from 'vitest';
import { BADGES, earned, newlyEarned, recordBadges, type BadgeSave } from './badges';

const win = (stars = 3): { done: boolean; stars: number } => ({ done: true, stars });
const levels = (from: number, to: number, stars = 3): NonNullable<BadgeSave['levels']> => {
  const out: NonNullable<BadgeSave['levels']> = {};
  for (let l = from; l <= to; l++) out[l] = win(stars);
  return out;
};

describe('badge table', () => {
  it('has 12 badges with unique ids', () => {
    expect(BADGES).toHaveLength(12);
    expect(new Set(BADGES.map((b) => b.id)).size).toBe(12);
  });

  it('a brand-new save earns nothing', () => {
    expect(earned({})).toEqual([]);
    expect(earned({ levels: {}, streak: 0, stats: {} })).toEqual([]);
  });
});

describe('level count badges', () => {
  it('first level: one finished level', () => {
    expect(earned({ levels: { 1: win() } })).toEqual(['first-level']);
    expect(earned({ levels: { 1: { done: false, stars: 3 } } })).toEqual([]);
  });

  it('10, 50 and 250 levels', () => {
    expect(earned({ levels: levels(1, 9, 1) })).not.toContain('levels-10');
    expect(earned({ levels: levels(1, 10, 1) })).toContain('levels-10');
    expect(earned({ levels: levels(1, 49, 1) })).not.toContain('levels-50');
    expect(earned({ levels: levels(1, 50, 1) })).toContain('levels-50');
    expect(earned({ levels: levels(1, 249, 1) })).not.toContain('levels-250');
    expect(earned({ levels: levels(1, 250, 1) })).toContain('levels-250');
  });
});

describe('tier badges (one per board size)', () => {
  it('5x5 needs levels 1-25, 6x6 26-60, 7x7 61-105, 8x8 106-160, 9x9 161-250', () => {
    const cases: [string, number, number][] = [
      ['tier-5', 1, 25],
      ['tier-6', 26, 60],
      ['tier-7', 61, 105],
      ['tier-8', 106, 160],
      ['tier-9', 161, 250],
    ];
    for (const [id, from, to] of cases) {
      expect(earned({ levels: levels(from, to - 1, 1) }), `${id} one short`).not.toContain(id);
      expect(earned({ levels: levels(from, to, 1) }), id).toContain(id);
    }
  });
});

describe('daily streak badges', () => {
  it('7 and 30 days, from the current streak or the best streak', () => {
    expect(earned({ streak: 6 })).toEqual([]);
    expect(earned({ streak: 7 })).toEqual(['daily-7']);
    expect(earned({ stats: { bestStreak: 29 } })).toEqual(['daily-7']);
    expect(earned({ stats: { bestStreak: 30 } })).toEqual(['daily-7', 'daily-30']);
  });
});

describe('ten three-flame wins in a row', () => {
  it('needs ten consecutive levels each won with three flames', () => {
    expect(earned({ levels: levels(5, 14, 3) })).toContain('flames-10-row');
    expect(earned({ levels: levels(5, 13, 3) })).not.toContain('flames-10-row');
  });

  it('a two-flame level breaks the run', () => {
    const l = levels(1, 19, 3);
    l[10] = win(2);
    expect(earned({ levels: l })).not.toContain('flames-10-row');
    l[10] = win(3);
    expect(earned({ levels: l })).toContain('flames-10-row');
  });
});

describe('recorded badges are never lost', () => {
  it('earned keeps a recorded badge even if the save no longer proves it', () => {
    expect(earned({}, { badges: { 'levels-10': '2026-11-01' } })).toEqual(['levels-10']);
  });

  it('newlyEarned lists only unrecorded badges; recordBadges stamps them once', () => {
    const save: BadgeSave = { levels: levels(1, 10, 1) };
    expect(newlyEarned(save)).toEqual(['first-level', 'levels-10']);
    const stamped = recordBadges({}, ['first-level'], '2026-11-17');
    expect(newlyEarned(save, { badges: stamped })).toEqual(['levels-10']);
    expect(recordBadges({ badges: stamped }, ['first-level'], '2030-01-01')).toEqual(stamped);
  });
});

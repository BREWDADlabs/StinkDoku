import { describe, expect, it } from 'vitest';
import { dragonsPlaced, levelsWon } from './stats';

describe('levelsWon', () => {
  it('counts finished levels only, not ones in progress', () => {
    expect(levelsWon({ 1: { done: true }, 2: { done: true }, 3: { done: false }, 4: {} })).toBe(2);
    expect(levelsWon({})).toBe(0);
    expect(levelsWon(null)).toBe(0);
  });
});

describe('dragonsPlaced', () => {
  it('reads stats.wins', () => {
    expect(dragonsPlaced({ wins: 41 })).toBe(41);
    expect(dragonsPlaced({})).toBe(0);
    expect(dragonsPlaced(undefined)).toBe(0);
    expect(dragonsPlaced({ wins: -3 })).toBe(0);
  });
});

describe('statsBySize', () => {
  it('groups finished levels by board size with flames, average and best time', async () => {
    const { statsBySize } = await import('./stats');
    const rows = statsBySize({
      '1': { done: true, stars: 3, seconds: 40 },
      '2': { done: true, stars: 2, seconds: 20 },
      '26': { done: true, stars: 1, seconds: 100 },
      '27': { done: false },
      '28': { stars: 3 },
      '300': { done: true, stars: 3 },
    });
    expect(rows).toEqual([
      { n: 5, games: 2, avgSeconds: 30, bestSeconds: 20, flames: 5 },
      { n: 6, games: 1, avgSeconds: 100, bestSeconds: 100, flames: 1 },
      { n: 9, games: 1, avgSeconds: 0, bestSeconds: 0, flames: 3 },
    ]);
  });
  it('is empty for no data, and averages the totals', async () => {
    const { statsBySize, averageSeconds } = await import('./stats');
    expect(statsBySize(null)).toEqual([]);
    expect(averageSeconds({ games: 4, totalTime: 250 })).toBe(63);
    expect(averageSeconds({})).toBe(0);
  });
});

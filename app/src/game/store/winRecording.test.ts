import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { newlyEarned } from '../../core/badges';
import { createGameStore } from './store';
import type { GameStore } from './types';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function open(level: number, save: SaveV2 = defaultSave(), mode: 'campaign' | 'daily' = 'campaign'): { store: GameStore; writes: SaveV2[] } {
  const writes: SaveV2[] = [];
  const store = createGameStore({
    persistence: {
      loadSave: () => structuredClone(save),
      writeSave: (s) => (writes.push(structuredClone(s)), true),
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: defaultExtras,
      writeExtras: () => true,
    },
  });
  const puzzle = levelPuzzle(level);
  store.startPlay({ mode, puzzle, level: mode === 'campaign' ? level : undefined, date: mode === 'daily' ? '2026-11-17' : undefined });
  return { store, writes };
}

function solve(store: GameStore, level: number): void {
  const p = levelPuzzle(level);
  for (let row = 0; row < p.n; row++) store.longPress(row * p.n + (p.solution[row] as number));
}

describe('winning a campaign level', () => {
  it('publishes the result, records the level, unlocks the next and saves at once', () => {
    const { store, writes } = open(1);
    vi.advanceTimersByTime(0);
    solve(store, 1);
    const win = store.win.value;
    expect(win).toMatchObject({ mode: 'campaign', level: 1, milestone: true, n: 5 });
    expect(win?.result).toMatchObject({ stars: 3, firstTime: true, recorded: true });
    expect(store.save.value.levels['1']).toMatchObject({ done: true, stars: 3 });
    expect(store.save.value.unlocked).toBe(2);
    expect(store.save.value.stats).toMatchObject({ games: 1, stars: 3 });
    expect(writes.at(-1)?.levels['1']?.done).toBe(true);
  });

  it('every correct dragon counts as a dragon placed; wrong ones do not', () => {
    const { store } = open(1);
    store.longPress(0); // wrong
    solve(store, 1);
    expect(store.save.value.stats.wins).toBe(5);
    expect(store.extras.value.dragonCounts.reduce((a, b) => a + b, 0)).toBe(5);
  });

  it('milestone levels are the first, every 25th and the last of each size', () => {
    for (const [level, milestone] of [[1, true], [25, true], [60, true], [4, false], [26, false]] as const) {
      const { store } = open(level, { ...defaultSave(), unlocked: level });
      solve(store, level);
      expect(store.win.value?.milestone, `level ${level}`).toBe(milestone);
    }
  });

  it('a replay records the better of the old and new results and shows the time to beat', () => {
    const save = defaultSave();
    save.unlocked = 2;
    save.levels['1'] = { done: true, stars: 3, seconds: 5 };
    const { store } = open(1, save);
    vi.advanceTimersByTime(0);
    solve(store, 1);
    expect(store.win.value?.result).toMatchObject({ firstTime: false, previousBestSeconds: 5, bestSeconds: 0 });
    expect(store.save.value.levels['1']?.seconds).toBe(0);
  });

  it('a tester jump above the unlocked level is not recorded and counts no dragons', () => {
    const { store, writes } = open(5);
    solve(store, 5);
    expect(store.win.value?.result.recorded).toBe(false);
    expect(store.save.value.levels['5']).toBeUndefined();
    expect(store.save.value.stats.wins).toBe(0);
    expect(writes.some((w) => w.levels['5'])).toBe(false);
  });

  it('starting another game clears the win', () => {
    const { store } = open(1);
    solve(store, 1);
    store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(2), level: 2 });
    expect(store.win.value).toBeNull();
  });
});

describe('winning practice (mode daily)', () => {
  it('publishes the result but records nothing: no stats, dragons placed, calendar day, streak or badge', () => {
    const save = defaultSave();
    save.streak = 6;
    save.lastDaily = '2026-11-16';
    save.stats = { ...save.stats, games: 9, stars: 20, totalTime: 500, bestStreak: 6, wins: 40 };
    const { store, writes } = open(6, save, 'daily');
    const p = levelPuzzle(6);
    store.longPress(0); // a wrong dragon too
    for (let row = 0; row < p.n; row++) store.longPress(row * p.n + (p.solution[row] as number));
    expect(store.win.value).toMatchObject({ mode: 'daily', date: '2026-11-17', milestone: false });
    expect(store.win.value?.result.recorded).toBe(false);
    expect(store.save.value.streak).toBe(6);
    expect(store.save.value.lastDaily).toBe('2026-11-16');
    expect(store.save.value.stats).toEqual(save.stats);
    expect(store.save.value.daily['2026-11-17']).toBeUndefined();
    expect(store.extras.value.dragonCounts.reduce((a, b) => a + b, 0)).toBe(0);
    expect(newlyEarned(store.save.value, store.extras.value)).not.toContain('daily-7');
    expect(writes.some((w) => w.daily['2026-11-17']?.done || w.streak !== 6)).toBe(false);
  });
});

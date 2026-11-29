import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from './store';
import type { GameStore } from './types';

// Golden level 1 (4x4): solution [2, 0, 3, 1].
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const WRONG = (row: number): number => row * 4 + (((PUZZLE.solution[row] ?? 0) + 1) % 4);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function open(level: number, mode: 'campaign' | 'daily' = 'campaign'): { store: GameStore; writes: number[] } {
  const writes: number[] = [];
  const store = createGameStore({
    persistence: {
      loadSave: defaultSave,
      writeSave: (s) => (writes.push(s.unlocked), true),
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: defaultExtras,
      writeExtras: () => true,
    },
  });
  store.startPlay({ mode, puzzle: PUZZLE, level: mode === 'campaign' ? level : undefined, date: mode === 'daily' ? '2026-11-17' : undefined });
  return { store, writes };
}

function lose(store: GameStore): void {
  for (let row = 0; row < 3; row++) store.longPress(WRONG(row));
}

describe('losing, second wind and trying again', () => {
  it('out of puff loses the game and counts one loss for the level', () => {
    const { store } = open(20);
    lose(store);
    expect(store.play.value?.lost).toBe(true);
    expect(store.lossCount()).toBe(1);
    expect(store.lossCount(11)).toBe(0);
  });

  it('second wind (campaign): one puff left, the clock runs again, only once per attempt', () => {
    const { store } = open(20);
    lose(store);
    expect(store.secondWind()).toBe(true);
    expect(store.play.value).toMatchObject({ lost: false, puffs: 1, secondWindUsed: true });
    store.longPress(WRONG(3));
    expect(store.play.value?.lost).toBe(true);
    expect(store.secondWind()).toBe(false);
    expect(store.lossCount()).toBe(2);
  });

  it('second wind is not offered in a daily or when the game is not lost', () => {
    const daily = open(1, 'daily');
    lose(daily.store);
    expect(daily.store.secondWind()).toBe(false);
    expect(open(20).store.secondWind()).toBe(false);
  });

  it('try again gives a fresh board and puffs, and a new attempt may use second wind again', () => {
    const { store } = open(20);
    lose(store);
    store.secondWind();
    store.longPress(WRONG(3));
    store.tryAgain();
    expect(store.play.value).toMatchObject({ lost: false, puffs: 3, secondWindUsed: false, hintsUsed: 0 });
    expect(store.elapsedMs.value).toBe(0);
    expect(store.lossCount()).toBe(2);
  });
});

describe('skipping a level', () => {
  it('is not allowed before two losses', () => {
    const { store } = open(20);
    lose(store);
    expect(store.skipLevel()).toBeNull();
  });

  it('after two losses it unlocks the next level and returns it', () => {
    const { store, writes } = open(20);
    lose(store);
    store.tryAgain();
    lose(store);
    expect(store.lossCount()).toBe(2);
    expect(store.skipLevel()).toBe(21);
    expect(store.save.value.unlocked).toBe(21);
    expect(writes).toContain(21);
  });

  it('the tutorial cannot be lost: a wrong dragon there costs no puff, so there is nothing to skip', () => {
    for (const level of [1, 3, 10]) {
      const { store } = open(level);
      lose(store);
      expect(store.play.value?.puffs, `level ${level}`).toBe(3);
      expect(store.play.value?.lost, `level ${level}`).toBe(false);
      expect(store.play.value?.wrongs, `level ${level}`).toBe(3);
      expect(store.skipLevel(), `level ${level}`).toBeNull();
    }
  });

  it('never lowers an unlock the player already has', () => {
    const save = defaultSave();
    save.unlocked = 30;
    const store = createGameStore({
      persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    });
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 20 });
    lose(store);
    store.tryAgain();
    lose(store);
    store.skipLevel();
    expect(store.save.value.unlocked).toBe(30);
  });
});

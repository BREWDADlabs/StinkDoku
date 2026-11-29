import { describe, expect, it } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { t } from '../../brand/strings';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from './store';

// Restart only clears the board: the puffs, the hints used and the clock carry on, so it cannot be used to undo a
// mistake (a wrong dragon shows where a dragon is not). "Try again" after running out of puff, and a level that is
// already won, start a genuinely new attempt.

// Row r has its dragon in column solution[r]; square 1 (row 0, column 1) is wrong.
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const WRONG = 1;
const RIGHT = PUZZLE.solution.map((col, row) => row * PUZZLE.n + col);

function make() {
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  store.setVisible(true);
  return store;
}

describe('Restart', () => {
  for (const start of [{ mode: 'campaign' as const, level: 20 }, { mode: 'daily' as const, date: '2026-11-28' }]) {
    it(`in ${start.mode}: clears the board, and keeps the puffs, the hints used and the clock`, () => {
      const store = make();
      store.startPlay({ ...start, puzzle: PUZZLE });
      store.longPress(WRONG);
      store.longPress(RIGHT[1]!);
      store.useHint();
      store.elapsedMs.value = 30_000;
      expect(store.play.value?.puffs).toBe(2);
      store.restart();
      const play = store.play.value!;
      expect(play.marks.every((m) => m === 0)).toBe(true);
      expect(play.puffs).toBe(2);
      expect(play.hintsUsed).toBe(1);
      expect(store.elapsedMs.value).toBeGreaterThanOrEqual(30_000);
      store.dispose();
    });
  }

  it('three flames are impossible after a mistake and a restart', () => {
    const store = make();
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 20 });
    store.longPress(WRONG);
    store.restart();
    for (const i of RIGHT) store.longPress(i);
    expect(store.win.value?.result.stars).toBeLessThan(3);
    store.dispose();
  });

  it('"Try again" after running out of puff is a new attempt with full puffs and hints', () => {
    const store = make();
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 20 });
    for (const i of [1, 3, 5]) store.longPress(i);
    expect(store.play.value?.lost).toBe(true);
    store.tryAgain();
    expect(store.play.value?.puffs).toBe(3);
    expect(store.play.value?.hintsUsed).toBe(0);
    expect(store.play.value?.lost).toBe(false);
    store.dispose();
  });

  it('a lost board is never stuck: Restart there starts a new attempt too', () => {
    const store = make();
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 20 });
    for (const i of [1, 3, 5]) store.longPress(i);
    store.restart();
    expect(store.play.value?.puffs).toBe(3);
    expect(store.play.value?.lost).toBe(false);
    store.dispose();
  });
});

describe('the Restart question says what Restart does', () => {
  it('for a level and for a race', () => {
    expect(t('game.restartBody')).toBe('Clears the board. Your puffs, hints and time stay.');
    expect(t('game.restartBodyRace')).toMatch(/mistakes, hints and race time still count/);
  });
});

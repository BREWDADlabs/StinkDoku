import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { resultsShown, watchBadges } from './badgeWatch';
import { createGameStore } from './store/store';

const showToast = vi.hoisted(() => vi.fn());
vi.mock('../brand/ui', async (original) => ({ ...(await original<object>()), showToast }));

// Golden level 1 (4x4): solution [2, 0, 3, 1]. Winning it earns the first badge.
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
afterEach(() => {
  resultsShown.value = false;
  showToast.mockClear();
});

function win() {
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const stop = watchBadges(store);
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 1 });
  PUZZLE.solution.forEach((col, row) => store.longPress(row * 4 + col));
  return { store, stop };
}

describe('a badge earned by a win', () => {
  it('is recorded at once but only cheered when the results show, not over the picture reveal', () => {
    const { store, stop } = win();
    expect(store.extras.value.badges['first-level'], 'recorded now, never lost').toMatch(/^\d{4}-/);
    expect(showToast, 'no toast over the reveal').not.toHaveBeenCalled();
    resultsShown.value = true;
    expect(showToast).toHaveBeenCalledOnce();
    expect(showToast.mock.calls[0]?.[0]).toBe('Badge earned: First dragon home');
    stop();
  });
  it('is cheered at once when there is no win on screen (a badge the save already proves)', () => {
    const save = defaultSave();
    save.levels = { '1': { done: true, stars: 3, seconds: 30 } as never };
    const store = createGameStore({
      persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    });
    const stop = watchBadges(store);
    expect(showToast).toHaveBeenCalledOnce();
    stop();
  });
});

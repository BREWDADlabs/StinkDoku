import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from './store';

// Leaving a Daily Race unfinished (Home) and starting a normal level must give the level its own clock, hints and
// mistakes: the race stays in the save, where Resume finds it, but it is no longer the game on screen.
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
let clock = 1_000_000;
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const advance = (ms: number): void => {
  for (let t = 0; t < ms; t += 250) {
    clock += 250;
    vi.advanceTimersByTime(250);
  }
};

describe('a level started while a Daily Race is unfinished', () => {
  it('has its own clock, its own hints after Try again, and leaves the race entry alone', () => {
    const writes: { race: Record<string, unknown> }[] = [];
    const store = createGameStore({ persistence: { loadSave: () => ({ ...defaultSave(), unlocked: 50 }), writeSave: (s) => (writes.push(s as never), true), loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true }, now: () => clock });
    store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-17' });
    store.setRace({ date: '2026-11-17', startedAt: clock, serverOffset: 0, token: 'tok', mistakes: 0, log: [], logOk: true });
    store.longPress(2); // a dragon is placed in the race
    advance(300_000);
    store.pause();
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 30 });
    expect(store.race.value, 'the race is not the game on screen').toBeNull();
    advance(1000);
    expect(store.elapsedMs.value).toBeLessThan(5000);
    store.showHint();
    store.dismissHint();
    for (const cell of [1, 3, 4]) store.longPress(cell); // out of puff
    store.tryAgain();
    expect(store.play.value?.hintsUsed).toBe(0);
    store.flush();
    const entry = writes.map((w) => w.race['2026-11-17'] as { mistakes: number } | undefined).filter(Boolean).pop();
    expect(entry?.mistakes ?? 0, 'the level mistakes did not go into the race').toBe(0);
    store.dispose();
  });
});

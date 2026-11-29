import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from './store';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
let clock = 1_000_000;
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function open() {
  const writes: ReturnType<typeof defaultSave>[] = [];
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: (s) => (writes.push(s), true), loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    now: () => clock,
  });
  store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-17' });
  store.setRace({ date: '2026-11-17', startedAt: clock + 5000, serverOffset: 5000, token: 'tok', mistakes: 0, log: [], logOk: true });
  return { store, writes };
}
const advance = (ms: number): void => {
  for (let t = 0; t < ms; t += 250) {
    clock += 250;
    vi.advanceTimersByTime(250);
  }
};

describe('race state', () => {
  it('the clock follows the server time, and keeps going while paused', () => {
    const { store } = open();
    advance(2000);
    expect(store.elapsedMs.value).toBe(2000);
    store.pause();
    advance(1000);
    expect(store.elapsedMs.value).toBe(3000);
    store.dispose();
  });
  it('saves the race under save.race[date] with the save format\'s field names, and counts wrong dragons', () => {
    const { store, writes } = open();
    store.longPress(1); // wrong
    store.flush();
    const entry = writes.at(-1)?.race['2026-11-17'];
    expect(entry).toMatchObject({ startedAt: clock + 5000, serverOffset: 5000, hearts: 2, mistakes: 1, done: false });
    store.dispose();
  });
  it('a restart keeps the mistakes made so far', () => {
    const { store } = open();
    store.longPress(1);
    store.restart();
    expect(store.race.value?.mistakes).toBe(1);
    expect(store.play.value?.wrongs).toBeUndefined();
    store.dispose();
  });
  it('a restart or a new try keeps the hints taken so far: a race has three hints in all, not three per try', () => {
    const { store } = open();
    expect(store.showHint()).not.toBeNull();
    store.dismissHint();
    expect(store.showHint()).not.toBeNull();
    store.restart();
    expect(store.play.value?.hintsUsed).toBe(2);
    store.dismissHint();
    expect(store.showHint()).not.toBeNull();
    for (let i = 0; i < 3; i++) store.longPress(1); // out of puff
    expect(store.play.value?.lost).toBe(true);
    store.tryAgain();
    expect(store.play.value).toMatchObject({ hintsUsed: 3, puffs: 3, lost: false });
    expect(store.showHint()).toBeNull();
    store.dispose();
  });
  it('outside a race a restart only clears the board: the hints used stay used', () => {
    const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
    store.startPlay({ mode: 'daily', puzzle: PUZZLE, date: '2026-11-17' });
    store.showHint();
    const used = store.play.value?.hintsUsed ?? 0;
    store.restart();
    expect(store.play.value?.hintsUsed).toBe(used);
    store.dispose();
  });
});

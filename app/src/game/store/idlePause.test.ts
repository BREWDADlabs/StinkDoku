// A board left on screen with no touch for ten minutes pauses itself (the "Paused. Tap to resume." state), and the idle
// minutes are not charged to the player. A race follows the server clock and a match cannot pause, so they are left alone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore, type GameStore } from './store';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const MIN = 60_000;

let clock = 0;
const advance = (ms: number): void => {
  for (let t = 0; t < ms; t += 250) {
    const step = Math.min(250, ms - t);
    clock += step;
    vi.advanceTimersByTime(step);
  }
};
function open(mode: 'campaign' | 'daily' | 'race' | 'h2h'): { store: GameStore; writes: ReturnType<typeof vi.fn> } {
  const writes = vi.fn(() => true);
  const store = createGameStore({
    persistence: { loadSave: (): SaveV2 => ({ ...defaultSave(), unlocked: 10 }), writeSave: writes, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    now: () => clock,
  });
  store.startPlay({ mode, puzzle: PUZZLE, level: mode === 'campaign' ? 4 : undefined, date: mode === 'daily' ? '2026-11-17' : undefined });
  return { store, writes };
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 5_000_000;
});
afterEach(() => vi.useRealTimers());

describe('ten minutes without a touch', () => {
  it('pauses a campaign board, and the idle minutes are not counted', () => {
    const { store } = open('campaign');
    advance(30_000);
    store.tap(5); // the last touch: the clock reads 0:30
    advance(10 * MIN + 2000);
    expect(store.paused.value).toBe(true);
    expect(store.elapsedMs.value).toBe(30_000);
    expect(store.play.value?.elapsedMs).toBe(30_000); // and what is saved
    advance(5 * MIN);
    expect(store.elapsedMs.value).toBe(30_000); // the clock is stopped
  });
  it('does not pause at 9 minutes, and a touch starts the ten minutes again', () => {
    const { store } = open('campaign');
    advance(9 * MIN);
    expect(store.paused.value).toBe(false);
    store.touch();
    advance(9 * MIN);
    expect(store.paused.value).toBe(false);
    advance(2 * MIN);
    expect(store.paused.value).toBe(true);
  });
  it('writes the save when it pauses', () => {
    const { store, writes } = open('campaign');
    const before = writes.mock.calls.length;
    advance(10 * MIN + 2000);
    expect(store.paused.value).toBe(true);
    expect(writes.mock.calls.length).toBeGreaterThan(before);
  });
  it('resume carries on from the paused time, and starts the ten minutes again', () => {
    const { store } = open('campaign');
    advance(10 * MIN + 2000);
    expect(store.paused.value).toBe(true);
    const at = store.elapsedMs.value;
    store.resume();
    advance(5000);
    expect(store.paused.value).toBe(false);
    expect(store.elapsedMs.value).toBe(at + 5000);
    advance(9 * MIN);
    expect(store.paused.value).toBe(false);
  });
  it('a daily practice board pauses the same way', () => {
    const { store } = open('daily');
    advance(10 * MIN + 2000);
    expect(store.paused.value).toBe(true);
  });
});

describe('what it leaves alone', () => {
  it('a race keeps running on its own clock', () => {
    const { store } = open('race');
    advance(11 * MIN);
    expect(store.paused.value).toBe(false);
    expect(store.elapsedMs.value).toBe(11 * MIN);
  });
  it('a head-to-head match never pauses', () => {
    const { store } = open('h2h');
    advance(11 * MIN);
    expect(store.paused.value).toBe(false);
  });
  it('a board that is already paused stays as it is, with its time', () => {
    const { store } = open('campaign');
    advance(20_000);
    store.pause();
    advance(11 * MIN);
    expect(store.paused.value).toBe(true);
    expect(store.elapsedMs.value).toBe(20_000);
  });
});

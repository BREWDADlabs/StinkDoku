import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore, type GameStore } from './store';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };

const persistence = () => ({
  loadSave: (): SaveV2 => ({ ...defaultSave(), unlocked: 10 }),
  writeSave: vi.fn(() => true),
  loadSettings: defaultSettings,
  writeSettings: vi.fn(() => true),
  loadExtras: defaultExtras,
  writeExtras: vi.fn(() => true),
});

let clock = 0;
const advance = (ms: number): void => {
  for (let t = 0; t < ms; t += 250) {
    const step = Math.min(250, ms - t);
    clock += step;
    vi.advanceTimersByTime(step);
  }
};

function open(mode: 'campaign' | 'daily' | 'race' | 'h2h') {
  const p = persistence();
  const store: GameStore = createGameStore({ persistence: p, now: () => clock });
  store.startPlay({ mode, puzzle: PUZZLE, level: mode === 'campaign' ? 4 : undefined, date: mode === 'daily' ? '2026-11-17' : undefined });
  return { store, p };
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 5_000_000;
});
afterEach(() => vi.useRealTimers());

describe('pause', () => {
  it('pause stops the timer, saves at once, and resume starts it again', () => {
    const { store, p } = open('campaign');
    store.tap(5);
    advance(2000);
    const before = p.writeSave.mock.calls.length; // the 300 ms debounced save of the tap
    store.pause();
    expect(store.paused.value).toBe(true);
    expect(p.writeSave).toHaveBeenCalledTimes(before + 1); // pause saves at once, exactly once
    advance(5000);
    expect(store.elapsedMs.value).toBe(2000);
    store.resume();
    advance(1000);
    expect(store.elapsedMs.value).toBe(3000);
  });

  it('taps are ignored while paused', () => {
    const { store } = open('campaign');
    store.pause();
    store.tap(5);
    expect(store.play.value?.marks[5]).toBe(0);
    expect(store.useHint()).toBe(false);
  });

  it('head-to-head has no pause', () => {
    const { store } = open('h2h');
    store.pause();
    expect(store.paused.value).toBe(false);
  });

  it('race can pause taps but the race clock keeps running', () => {
    const { store } = open('race');
    advance(1000);
    store.pause();
    expect(store.paused.value).toBe(true);
    advance(1000);
    expect(store.elapsedMs.value).toBe(2000);
  });
});

describe('going to the background', () => {
  it('auto-pauses a campaign game and saves immediately', () => {
    const { store, p } = open('campaign');
    store.tap(5);
    advance(500);
    store.setVisible(false);
    expect(store.paused.value).toBe(true);
    expect(p.writeSave).toHaveBeenCalled();
    advance(5000);
    expect(store.elapsedMs.value).toBe(500);
    store.setVisible(true);
    expect(store.paused.value).toBe(true);
    store.resume();
    advance(1000);
    expect(store.elapsedMs.value).toBe(1500);
  });

  it('auto-pauses a daily too, but not race or head-to-head (they still save)', () => {
    expect(open('daily').store.setVisible(false)).toBeUndefined();
    const daily = open('daily');
    daily.store.setVisible(false);
    expect(daily.store.paused.value).toBe(true);
    for (const mode of ['race', 'h2h'] as const) {
      const g = open(mode);
      g.store.setVisible(false);
      expect(g.store.paused.value, mode).toBe(false);
    }
  });

  it('the timer does not run while the page is hidden', () => {
    const { store } = open('race');
    advance(1000);
    store.setVisible(false);
    advance(3000);
    expect(store.elapsedMs.value).toBe(1000);
    store.setVisible(true);
    advance(1000);
    expect(store.elapsedMs.value).toBe(2000);
  });
});

describe('the play time is stored as the clock runs', () => {
  const lastSaved = (p: ReturnType<typeof persistence>): SaveV2 => (p.writeSave.mock.calls.at(-1) as unknown as [SaveV2])[0];

  it('stores the time every 5 seconds with no move, so a killed app loses at most 5 seconds', () => {
    const { store, p } = open('campaign');
    advance(4750);
    expect(p.writeSave).not.toHaveBeenCalled(); // nothing is written between the boundaries
    advance(250);
    expect(p.writeSave).toHaveBeenCalledTimes(1); // the 5 s boundary
    expect(lastSaved(p).levels[4]?.elapsed).toBe(5);
    advance(9750); // 14.75 s: the 10 s boundary was written, the next is not yet there
    expect(store.elapsedMs.value).toBe(14750);
    expect(p.writeSave).toHaveBeenCalledTimes(2);
    expect(lastSaved(p).levels[4]?.elapsed).toBe(10);
    // The app opens again from what was stored.
    const stored = lastSaved(p);
    const again = createGameStore({ persistence: { ...persistence(), loadSave: () => stored }, now: () => clock });
    again.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 4 });
    expect(again.elapsedMs.value).toBe(10_000);
  });

  it('a kill 3 seconds after the last write restores to within 5 seconds and never backwards', () => {
    const { store, p } = open('campaign');
    let previous = 0;
    for (let ms = 250; ms <= 60_000; ms += 250) {
      advance(250);
      const written = p.writeSave.mock.calls.length > 0 ? (lastSaved(p).levels[4]?.elapsed ?? 0) * 1000 : 0;
      expect(written).toBeGreaterThanOrEqual(previous); // what is stored only goes forward
      expect(store.elapsedMs.value - written).toBeLessThan(5000 + 1); // and is never more than 5 s behind
      previous = written;
    }
    advance(3000); // 3 s after the 60 s write: killed here
    const stored = lastSaved(p);
    const again = createGameStore({ persistence: { ...persistence(), loadSave: () => stored }, now: () => clock });
    again.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 4 });
    expect(again.elapsedMs.value).toBe(60_000);
    expect(store.elapsedMs.value - again.elapsedMs.value).toBe(3000);
  });

});

describe('what stores the exact time at once', () => {
  const lastSaved = (p: ReturnType<typeof persistence>): SaveV2 => (p.writeSave.mock.calls.at(-1) as unknown as [SaveV2])[0];

  it('a move, a pause and the page going hidden each store the exact time at once', () => {
    const { store, p } = open('campaign');
    advance(2000);
    store.tap(5);
    advance(300); // the debounced save of the move
    expect(lastSaved(p).levels[4]?.elapsed).toBe(2);
    expect(lastSaved(p).levels[4]?.marks?.[5]).toBe(1);
    advance(1500);
    store.pause();
    expect(lastSaved(p).levels[4]?.elapsed).toBe(3); // 3.8 s, whole seconds
    store.resume();
    advance(1000); // 4.8 s: before the 5 s boundary
    store.setVisible(false); // what the Capacitor pause event and visibilitychange call
    expect(lastSaved(p).levels[4]?.elapsed).toBe(4);
    expect(p.writeSave).toHaveBeenCalledTimes(3); // the move, the pause and the hide: nothing from the clock before 5 s
  });

  it('a win stores the finished level at once, between the 5 second boundaries', () => {
    const { store, p } = open('campaign');
    advance(7300);
    for (let row = 0; row < PUZZLE.n; row++) store.longPress(row * PUZZLE.n + (PUZZLE.solution[row] as number));
    expect(store.win.value).not.toBeNull();
    const last = lastSaved(p);
    expect(last.levels[4]).toMatchObject({ done: true });
    expect(last.levels[4]?.seconds).toBe(7);
  });

  it('a daily is stored on the 5 second boundary too', () => {
    const { p } = open('daily');
    advance(5000);
    expect(lastSaved(p).daily['2026-11-17']?.elapsed).toBe(5);
  });

  it('keeps the marks with the time, and leaves the save signal alone', () => {
    const { store, p } = open('daily');
    store.tap(5);
    advance(300); // the move's own save
    const signal = store.save.value;
    advance(4700);
    expect(lastSaved(p).daily['2026-11-17']?.elapsed).toBe(5);
    expect(lastSaved(p).daily['2026-11-17']?.marks?.[5]).toBe(1);
    expect(store.save.value).toBe(signal); // nothing that watches the save runs for a clock tick
  });

  it('stores nothing while paused or hidden, and nothing for a race (its clock is the server\'s)', () => {
    const { store, p } = open('campaign');
    store.pause();
    const paused = p.writeSave.mock.calls.length;
    advance(5000);
    expect(p.writeSave).toHaveBeenCalledTimes(paused);
    const race = open('race');
    advance(5000);
    expect(race.p.writeSave).not.toHaveBeenCalled();
  });
});

describe('sleep, restart and dispose', () => {
  it('dragons fall asleep after 2 minutes without play, and any play wakes them', () => {
    const { store } = open('campaign');
    advance(119_000);
    expect(store.asleep.value).toBe(false);
    advance(2000);
    expect(store.asleep.value).toBe(true);
    store.tap(5);
    expect(store.asleep.value).toBe(false);
  });

  it('restart clears the board and keeps the hints used and the clock', () => {
    const { store } = open('campaign');
    store.tap(5);
    store.useHint();
    advance(3000);
    const before = store.elapsedMs.value;
    store.restart();
    expect(store.play.value?.marks[5]).toBe(0);
    expect(store.play.value?.hintsUsed).toBe(1);
    expect(store.elapsedMs.value).toBeGreaterThanOrEqual(before);
  });

  it('dispose stops the clock and flushes a pending save', () => {
    const { store, p } = open('campaign');
    store.tap(5);
    store.dispose();
    expect(p.writeSave).toHaveBeenCalledTimes(1);
    advance(5000);
    expect(store.elapsedMs.value).toBe(0);
  });

  it('go changes the screen', () => {
    const { store } = open('campaign');
    store.go('settings');
    expect(store.screen.value).toBe('settings');
  });
});

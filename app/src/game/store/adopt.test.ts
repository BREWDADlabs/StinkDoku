// The store's part of the parked game. `capture` takes the whole game, `adopt` installs one straight into the
// signals (never through startPlay or the saved-entry rules), and `held` freezes the board without being `paused`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import * as pauseRules from '../../core/pause';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import * as progress from './progress';
import { createGameStore } from './store';
import type { GameSnapshot, GameStore } from './types';

vi.mock('./progress', { spy: true });
vi.mock('../../core/pause', { spy: true });

const PUZZLE = generate(6, 77);
const OTHER = generate(5, 5);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

function make(): { store: GameStore; saves: SaveV2[] } {
  const saves: SaveV2[] = [];
  let save = { ...defaultSave(), unlocked: 20 };
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: (next) => (saves.push((save = next)), true), loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  return { store, saves };
}

/** A game with claws, undo and redo steps, a hint on screen and 4 s on the clock. */
function game(): { store: GameStore; saves: SaveV2[] } {
  const made = make();
  made.store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 12 });
  for (const cell of [1, 2, 8, 9]) made.store.tap(cell);
  made.store.undo();
  made.store.showHint();
  tick(4000);
  return made;
}

describe('capture', () => {
  it('returns the whole game with the clock synced and the double-tap window cleared, and holds it', () => {
    const { store, saves } = game();
    store.tap(20);
    const written = saves.length;
    const snap = store.capture();
    expect(snap).toMatchObject({ mode: 'campaign', level: 12, date: null, paused: false, elapsedMs: 4000, hint: null, losses: {} });
    expect(snap.play).toEqual({ ...store.play.peek(), lastTap: null });
    expect(snap.play?.elapsedMs).toBe(4000);
    expect(store.play.peek()?.lastTap).not.toBeNull(); // the live board keeps it; only the copy is cleared
    expect(saves.length).toBe(written + 1); // the normal save was flushed
    expect(saves.at(-1)?.levels['12']?.marks).toEqual(store.play.peek()?.marks);
    expect(store.held.peek()).toBe(true);
    expect(store.paused.peek()).toBe(false); // held is not paused
    tick(5000);
    expect(store.elapsedMs.peek()).toBe(4000);
  });

  it('says why a game cannot be set aside, without touching it', () => {
    const { store } = make();
    expect(store.parkBlock()).toBeNull(); // no board at all is fine
    store.startPlay({ mode: 'h2h', puzzle: PUZZLE });
    expect(store.parkBlock()).toBe('timed');
    store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-18' });
    expect(store.parkBlock()).toBe('timed');
    store.startPlay({ mode: 'daily', puzzle: PUZZLE, date: '2026-11-18' });
    expect(store.parkBlock()).toBeNull();
    PUZZLE.solution.forEach((col, row) => store.longPress(row * PUZZLE.n + col));
    expect(store.parkBlock()).toBe('finished');
  });
});

describe('adopt', () => {
  it('sets the signals straight from the snapshot and never goes through startPlay or the saved-entry rules', () => {
    const { store } = game();
    const snap = JSON.parse(JSON.stringify({ ...store.capture(), losses: { 12: 2, 40: 1 } })) as GameSnapshot;
    store.startPlay({ mode: 'h2h', puzzle: OTHER });
    store.tap(3);
    tick(9000);
    const startPlay = vi.spyOn(store, 'startPlay');
    vi.mocked(progress.restorePlay).mockClear();
    vi.mocked(pauseRules.restoreState).mockClear();

    store.adopt(snap);

    expect(startPlay).not.toHaveBeenCalled();
    expect(progress.restorePlay).not.toHaveBeenCalled();
    expect(pauseRules.restoreState).not.toHaveBeenCalled();
    expect(store.play.peek()).toEqual(snap.play);
    expect(store.mode.peek()).toBe('campaign');
    expect(store.level.peek()).toBe(12);
    expect(store.date.peek()).toBeNull();
    expect(store.paused.peek()).toBe(false);
    expect(store.elapsedMs.peek()).toBe(4000);
    expect(store.hint.peek()).toEqual(snap.hint);
    expect(store.win.peek()).toBeNull();
    expect(store.race.peek()).toBeNull();
    expect(store.lossCount()).toBe(2);
    expect(store.lossCount(40)).toBe(1);
    expect(store.lossCount(41)).toBe(0);
    expect(store.held.peek()).toBe(true);
  });

});

describe('adopt, the rest of the state', () => {
  it('keeps the pause flag of the snapshot, paused or running', () => {
    for (const paused of [true, false]) {
      const { store } = game();
      if (paused) store.pause();
      const snap = store.capture();
      store.startPlay({ mode: 'h2h', puzzle: OTHER });
      store.adopt(snap);
      expect(store.paused.peek()).toBe(paused);
      store.hold(false);
      expect(store.paused.peek()).toBe(paused);
      tick(1000);
      expect(store.elapsedMs.peek()).toBe(paused ? 4000 : 5000);
    }
  });

  it('a snapshot with no board clears the board and holds nothing', () => {
    const { store } = make();
    const none = store.capture();
    expect(none).toEqual({ mode: null, level: null, date: null, paused: false, elapsedMs: 0, play: null, hint: null, losses: {} });
    expect(store.held.peek()).toBe(false);
    store.startPlay({ mode: 'h2h', puzzle: OTHER });
    store.adopt(none);
    expect(store.play.peek()).toBeNull();
    expect(store.mode.peek()).toBeNull();
    expect(store.held.peek()).toBe(false);
  });

  it('does not replay a sound or a toast: no feedback event is published', () => {
    const { store } = game();
    const snap = store.capture();
    const seq = store.events.peek().seq;
    store.adopt(snap);
    store.hold(false);
    expect(store.events.peek().seq).toBe(seq);
  });
});

describe('held', () => {
  it('ignores every board action and pause or resume, and keeps the clock stopped', () => {
    const { store } = game();
    store.hold(true);
    const before = { play: store.play.peek(), hint: store.hint.peek(), paused: store.paused.peek() };
    store.tap(30);
    store.doubleTap(30);
    store.longPress(PUZZLE.solution[0] as number);
    store.paintCells([31, 32], 'x');
    store.undo();
    store.redo();
    expect(store.useHint()).toBe(false);
    expect(store.showHint()).toBeNull();
    expect(store.markHint()).toBe(false);
    store.dismissHint();
    store.pause();
    store.resume();
    store.restart();
    store.tryAgain();
    expect(store.secondWind()).toBe(false);
    store.setVisible(false); // going to the background does not turn the hold into a pause
    store.setVisible(true);
    tick(5000);
    expect({ play: store.play.peek(), hint: store.hint.peek(), paused: store.paused.peek() }).toEqual(before);
    expect(store.play.peek()).toBe(before.play);
    expect(store.elapsedMs.peek()).toBe(4000);
  });

  it('ends with hold(false): the clock runs and the board takes input again', () => {
    const { store } = game();
    store.hold(true);
    store.hold(false);
    tick(1000);
    expect(store.elapsedMs.peek()).toBe(5000);
    store.tap(30);
    expect(store.play.peek()?.marks[30]).toBe(1);
  });

  it('ends when another game starts', () => {
    const { store } = game();
    store.hold(true);
    store.startPlay({ mode: 'h2h', puzzle: OTHER });
    expect(store.held.peek()).toBe(false);
    store.tap(3);
    expect(store.play.peek()?.marks[3]).toBe(1);
  });
});

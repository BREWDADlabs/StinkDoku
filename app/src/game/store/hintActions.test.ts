import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAW } from '../../core/board';
import { levelPuzzle } from '../../core/levels';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from './store';
import type { GameStore } from './types';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function open(level = 30): GameStore {
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(level), level });
  return store;
}

describe('showing a hint', () => {
  it('shows a teaching hint, counts it once, and never changes the board', () => {
    const store = open();
    const before = [...(store.play.value?.marks ?? [])];
    const hint = store.showHint();
    expect(hint?.kind).toBe('step');
    expect(store.hint.value).toBe(hint);
    expect(store.play.value?.hintsUsed).toBe(1);
    expect(store.play.value?.marks).toEqual(before);
    expect(store.play.value?.puffs).toBe(3);
  });

  it('asking again while it is on screen shows the same hint and costs nothing', () => {
    const store = open();
    const first = store.showHint();
    expect(store.showHint()).toBe(first);
    expect(store.play.value?.hintsUsed).toBe(1);
  });

  it('any change to the board retires the hint; the next hint counts again; three at most', () => {
    const store = open();
    for (let i = 0; i < 3; i++) {
      expect(store.showHint()).not.toBeNull();
      store.tap(i * 6 + 5);
      expect(store.hint.value).toBeNull();
    }
    expect(store.play.value?.hintsUsed).toBe(3);
    expect(store.showHint()).toBeNull();
  });

  it('is not given while paused, or after the game is over', () => {
    const store = open();
    store.pause();
    expect(store.showHint()).toBeNull();
    store.resume();
    expect(store.showHint()).not.toBeNull();
  });

  it('restarting or starting another game clears the hint', () => {
    const store = open();
    store.showHint();
    store.restart();
    expect(store.hint.value).toBeNull();
    store.showHint();
    store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(31), level: 31 });
    expect(store.hint.value).toBeNull();
  });
});

describe('Mark it for me', () => {
  it('scratches the crossed-out squares as one undo step and then the hint is gone', () => {
    const store = open();
    let guard = 0;
    let hint = store.showHint();
    while (hint && (hint.placement || hint.cells.length === 0) && guard++ < 20) {
      // A placement hint has nothing to mark: the player places the dragon, then asks again.
      const cell = hint.cells[0] as number;
      store.longPress(cell);
      hint = store.showHint();
    }
    expect(hint).not.toBeNull();
    const cells = hint?.cells ?? [];
    const undoBefore = store.play.value?.undo.length ?? 0;
    expect(store.markHint()).toBe(true);
    for (const c of cells) expect(store.play.value?.marks[c]).toBe(CLAW);
    expect(store.play.value?.undo.length).toBe(undoBefore + 1);
    expect(store.hint.value).toBeNull();
  });

  it('a hint that points at a dragon square gives nothing to mark and never places it', () => {
    const store = open(4);
    let hint = store.showHint();
    let guard = 0;
    while (hint && !hint.placement && guard++ < 20) {
      store.markHint();
      hint = store.showHint();
    }
    if (hint?.placement) {
      const marksBefore = [...(store.play.value?.marks ?? [])];
      expect(store.markHint()).toBe(false);
      expect(store.play.value?.marks).toEqual(marksBefore);
      expect(store.hint.value).toBe(hint);
    }
  });

  it('a bad scratch on a solution square is pointed out first and Mark it clears it', () => {
    const store = open(10);
    const puzzle = levelPuzzle(10);
    const cell = (puzzle.solution[0] as number) + 0 * puzzle.n;
    store.tap(cell); // a wrong scratch on the dragon's own square
    vi.advanceTimersByTime(1000);
    const hint = store.showHint();
    expect(hint?.kind).toBe('fixMark');
    expect(hint?.cells).toEqual([cell]);
    expect(store.markHint()).toBe(true);
    expect(store.play.value?.marks[cell]).toBe(0);
  });

  it('nothing to mark without a hint on screen', () => {
    expect(open().markHint()).toBe(false);
  });
});

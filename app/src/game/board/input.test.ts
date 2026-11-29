import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { createInputController, type InputController } from './input';

// Golden level 1 (4x4): solution[row] is the dragon's column in that row.
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const RIGHT = (row: number): number => row * 4 + (PUZZLE.solution[row] ?? 0);
const WRONG = (row: number): number => row * 4 + (((PUZZLE.solution[row] ?? 0) + 1) % 4);

let clock = 1_000_000;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
});
afterEach(() => vi.useRealTimers());

function setup(puzzle: Puzzle = PUZZLE, wins = 0) {
  const save = defaultSave();
  save.stats.wins = wins;
  const store = createGameStore({
    persistence: {
      loadSave: () => structuredClone(save),
      writeSave: () => true,
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: defaultExtras,
      writeExtras: () => true,
    },
    now: () => clock,
  });
  store.startPlay({ mode: 'campaign', puzzle, level: 14 });
  let shown = false;
  const tip = { shown: () => shown, markShown: () => { shown = true; }, show: vi.fn() };
  const onHint = vi.fn();
  return { store, input: createInputController({ store, tip, onHint }), tip, onHint };
}

/** A press: down, optional moves, up, with times in ms from `at`. */
function press(input: InputController, cells: number[], at: number, holdMs = 60): void {
  const [first, ...rest] = cells;
  input.pointer('down', first as number, at);
  rest.forEach((cell, i) => input.pointer('move', cell, at + 10 * (i + 1)));
  input.pointer('up', cells[cells.length - 1] as number, at + holdMs);
}

const marks = (s: ReturnType<typeof setup>): number[] => [...(s.store.play.value?.marks ?? [])];

describe('gesture to action', () => {
  it('a tap scratches an empty square and a later tap clears it', () => {
    const s = setup();
    press(s.input, [5], 0);
    expect(marks(s)[5]).toBe(1);
    press(s.input, [5], 1000);
    expect(marks(s)[5]).toBe(0);
  });

  it('a double-tap places a dragon; a wrong one costs a puff and stores no mark', () => {
    const s = setup();
    press(s.input, [RIGHT(0)], 0);
    press(s.input, [RIGHT(0)], 150);
    expect(marks(s)[RIGHT(0)]).toBe(2);
    press(s.input, [WRONG(1)], 1000);
    press(s.input, [WRONG(1)], 1100);
    expect(s.store.play.value?.puffs).toBe(2);
    expect(marks(s)[WRONG(1)]).toBe(1); // only the claw from the first tap; no dragon is stored
  });

  it('a double-tap made in time still places its dragon when the page stalls between the two lifts', () => {
    // A slow tablet can be busy for a second after the first tap of a game (first claw drawn, sounds made ready). The
    // fingers went down 150 ms apart, so this is a double-tap, whenever the store gets to hear of the second one.
    const s = setup();
    press(s.input, [RIGHT(0)], 0);
    clock += 1000;
    press(s.input, [RIGHT(0)], 150);
    expect(marks(s)[RIGHT(0)]).toBe(2);
  });

  it('two taps too far apart never place a dragon, however quickly the store hears of them', () => {
    const s = setup();
    press(s.input, [WRONG(1)], 0);
    press(s.input, [WRONG(1)], 450); // more than the 400 ms window, and the store's own clock has not moved at all
    expect(marks(s)[WRONG(1)]).toBe(0); // claw on, claw off
    expect(s.store.play.value?.puffs).toBe(3);
  });

  it('holding a square never places a dragon: nothing happens while the finger is down, and lifting is a tap', () => {
    const s = setup();
    s.input.pointer('down', RIGHT(2), 0);
    vi.advanceTimersByTime(5000);
    expect(marks(s)[RIGHT(2)]).toBe(0);
    s.input.pointer('up', RIGHT(2), 5000);
    expect(marks(s)[RIGHT(2)]).toBe(1);
    expect(s.store.play.value?.puffs).toBe(3);
  });

  it('holding a wrong square costs no puff', () => {
    const s = setup();
    press(s.input, [WRONG(1)], 0, 3000);
    expect(s.store.play.value?.puffs).toBe(3);
    expect(marks(s)[WRONG(1)]).toBe(1);
  });
});

describe('swipes', () => {
  it('dragging from an empty square scratches every empty square it crosses, as one undo step', () => {
    const s = setup();
    press(s.input, [0, 1, 2, 3], 0);
    expect(marks(s).slice(0, 4)).toEqual([1, 1, 1, 1]);
    expect(s.store.play.value?.undo).toHaveLength(1);
    s.store.undo();
    expect(marks(s).slice(0, 4)).toEqual([0, 0, 0, 0]);
  });

  it('dragging from a claw erases the claws it crosses; dragons are never touched', () => {
    const s = setup();
    s.store.paintCells([5, 6, 7], 'x');
    s.store.longPress(RIGHT(1)); // cell 4
    press(s.input, [5, 6, 7, RIGHT(1)], 1000);
    expect(marks(s).slice(5, 8)).toEqual([0, 0, 0]);
    expect(marks(s)[RIGHT(1)]).toBe(2);
  });

  it('a swipe that starts on a dragon does nothing', () => {
    const s = setup();
    s.store.longPress(RIGHT(0));
    press(s.input, [RIGHT(0), 1, 3], 0); // cell 2 holds the dragon
    expect(marks(s)[1]).toBe(0);
    expect(marks(s)[3]).toBe(0);
    expect(marks(s)[RIGHT(0)]).toBe(2);
  });

  it('shows the swipe live and clears it at the end', () => {
    const s = setup();
    s.input.pointer('down', 0, 0);
    s.input.pointer('move', 1, 10);
    s.input.pointer('move', 2, 20);
    expect(s.input.preview.value).toEqual([0, 1, 2]);
    expect(s.input.previewMode.value).toBe('x');
    s.input.pointer('up', 2, 30);
    expect(s.input.preview.value).toEqual([]);
    expect(s.input.previewMode.value).toBe(null);
  });

  it('a swipe that starts slowly is still a swipe: resting on the first square places no dragon', () => {
    const s = setup();
    s.input.pointer('down', WRONG(0), 0);
    vi.advanceTimersByTime(900);
    s.input.pointer('move', WRONG(0) + 1, 900);
    vi.advanceTimersByTime(700);
    s.input.pointer('up', WRONG(0) + 1, 1600);
    expect(marks(s)[WRONG(0)]).toBe(1);
    expect(marks(s)[WRONG(0) + 1]).toBe(1);
    expect(s.store.play.value?.puffs).toBe(3);
  });
});

describe('swipe ticks', () => {
  it('ticks once for every square a swipe reaches, as it reaches it (not once when the finger lifts)', () => {
    const s = setup();
    const ticks: number[] = [];
    const input = createInputController({ store: s.store, onSwipeCell: (cell) => ticks.push(cell) });
    input.pointer('down', 0, 0);
    input.pointer('move', 1, 10);
    input.pointer('move', 2, 20);
    expect(ticks).toEqual([0, 1, 2]);
    input.pointer('move', 3, 30);
    input.pointer('move', 4, 40);
    input.pointer('up', 4, 50);
    expect(ticks).toEqual([0, 1, 2, 3, 4]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { createInputController } from './input';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(level = 1) {
  const store = createGameStore({
    persistence: {
      loadSave: defaultSave,
      writeSave: () => true,
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: defaultExtras,
      writeExtras: () => true,
    },
  });
  store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(level), level });
  const onHint = vi.fn();
  return { store, input: createInputController({ store, onHint }), onHint };
}

const k = (key: string, mods: Record<string, boolean> = {}) => ({ key, ...mods });

describe('moving and acting', () => {
  it('arrows move the focused square and stop at the edges', () => {
    const { input } = setup();
    input.key(k('ArrowRight'));
    input.key(k('ArrowDown'));
    expect(input.focused.value).toBe(6);
    for (let i = 0; i < 9; i++) input.key(k('ArrowLeft'));
    expect(input.focused.value).toBe(5);
    for (let i = 0; i < 9; i++) input.key(k('ArrowUp'));
    expect(input.focused.value).toBe(0);
  });

  it('X scratches, D places a dragon, Enter and Space act as a tap', () => {
    const { input, store } = setup();
    input.key(k('x'));
    expect(store.play.value?.marks[0]).toBe(1);
    input.key(k('ArrowRight'));
    input.key(k('Enter'));
    expect(store.play.value?.marks[1]).toBe(1);
    input.key(k('ArrowRight'));
    input.key(k(' '));
    expect(store.play.value?.marks[2]).toBe(1);
    input.key(k('ArrowRight'));
    input.key(k('D')); // level 1: the dragon of the top row is in column 5, so cell 3 is wrong
    expect(store.play.value?.puffs).toBe(3); // the tutorial costs no puff
    expect(store.play.value?.wrongs).toBe(1);
  });

  it('Enter or Space on a scratched square places a dragon, as the grid label says', () => {
    const { input, store } = setup();
    const right = (levelPuzzle(1).solution[0] as number); // the top row's dragon column
    for (let i = 0; i < right; i++) input.key(k('ArrowRight'));
    input.key(k('Enter'));
    expect(store.play.value?.marks[right]).toBe(1);
    input.key(k(' '));
    expect(store.play.value?.marks[right]).toBe(2);
    input.key(k('Enter')); // a placed dragon stays
    expect(store.play.value?.marks[right]).toBe(2);
  });

  it('keys with no use are left alone, and so are browser shortcuts with Ctrl or Cmd', () => {
    const { input } = setup();
    expect(input.key(k('q'))).toBe(false);
    expect(input.key(k('r', { ctrlKey: true }))).toBe(false);
    expect(input.key(k('c', { metaKey: true }))).toBe(false);
    expect(input.key(k('ArrowRight'))).toBe(true);
  });
});

describe('undo, redo, hint and pause', () => {
  it('Ctrl+Z and Cmd+Z undo; Shift with them redoes', () => {
    const { input, store } = setup();
    input.key(k('x'));
    input.key(k('z', { ctrlKey: true }));
    expect(store.play.value?.marks[0]).toBe(0);
    input.key(k('z', { ctrlKey: true, shiftKey: true }));
    expect(store.play.value?.marks[0]).toBe(1);
    input.key(k('z', { metaKey: true }));
    expect(store.play.value?.marks[0]).toBe(0);
    input.key(k('Z', { metaKey: true, shiftKey: true }));
    expect(store.play.value?.marks[0]).toBe(1);
  });

  it('H asks for a hint and P pauses and resumes', () => {
    const { input, store, onHint } = setup();
    input.key(k('h'));
    expect(onHint).toHaveBeenCalledTimes(1);
    input.key(k('p'));
    expect(store.paused.value).toBe(true);
    input.key(k('p'));
    expect(store.paused.value).toBe(false);
  });
});

describe('a whole level by keyboard alone', () => {
  it('solves level 1 with arrows and D', () => {
    const { input, store } = setup(1);
    const puzzle = levelPuzzle(1);
    const n = puzzle.n;
    for (let row = 0; row < n; row++) {
      const target = row * n + (puzzle.solution[row] as number);
      let guard = 0;
      while (input.focused.value !== target && guard++ < 30) {
        const at = input.focused.value;
        if (Math.floor(at / n) < row) input.key(k('ArrowDown'));
        else if (Math.floor(at / n) > row) input.key(k('ArrowUp'));
        else if (at % n < target % n) input.key(k('ArrowRight'));
        else input.key(k('ArrowLeft'));
      }
      input.key(k('d'));
    }
    expect(store.play.value?.done).toBe(true);
    expect(store.play.value?.puffs).toBe(3);
  });
});

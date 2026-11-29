import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { CLAW, DRAGON } from '../../core/board';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { Board } from './Board';
import { createInputController } from './input';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
});

function setup() {
  const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 14 });
  const input = createInputController({ store });
  const draw = () => render(<Board puzzle={PUZZLE} marks={store.play.value!.marks} input={input} />, host);
  return { store, draw };
}

describe('a screen reader on the board', () => {
  it('one activation scratches a square, a second places the dragon', async () => {
    const { store, draw } = setup();
    await act(draw);
    const tile = (): HTMLElement => host.querySelector('[data-index="2"]') as HTMLElement;
    await act(() => tile().click());
    expect(store.play.value?.marks[2]).toBe(CLAW);
    await act(draw);
    await act(() => tile().click());
    expect(store.play.value?.marks[2]).toBe(DRAGON);
  });

  it('a finger tap is one tap even when the board redraws before its click arrives (it never becomes a dragon)', async () => {
    const { store, draw } = setup();
    await act(draw);
    const tile = (): HTMLElement => host.querySelector('[data-index="5"]') as HTMLElement;
    const grid = host.querySelector('[role=grid]') as HTMLElement;
    const at = (type: string): PointerEvent => Object.assign(new MouseEvent(type, { bubbles: true, clientX: 1, clientY: 1 }), { pointerId: 1 }) as unknown as PointerEvent;
    await act(() => {
      tile().dispatchEvent(at('pointerdown'));
      grid.dispatchEvent(at('pointerup'));
    });
    await act(draw); // the claw is drawn before the click comes in, as on a phone
    await act(() => void tile().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(store.play.value?.marks[5]).toBe(CLAW);
    expect(store.play.value?.puffs).toBe(3);
  });
});

import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator } from '../../brand/anim';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { Board } from './Board';
import { createInputController } from './input';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const still = createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });

let host: HTMLElement;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  render(null, host);
  host.remove();
  vi.useRealTimers();
});

function setup() {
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
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 4 });
  const input = createInputController({ store });
  const App = () => (
    <div>
      <Board puzzle={PUZZLE} marks={store.play.value?.marks ?? []} input={input} animator={still} />
    </div>
  );
  host = document.createElement('div');
  document.body.append(host);
  return { store, input, App };
}

const pointer = (type: string, target: Element, time: number): Event => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { pointerId: 1, clientX: 0, clientY: 0 });
  Object.defineProperty(e, 'timeStamp', { value: time });
  target.dispatchEvent(e);
  return e;
};

describe('the board takes pointer input', () => {
  it('a pointer tap on a square scratches it, and the board shows the claw', async () => {
    const { App, store } = setup();
    await act(() => render(<App />, host));
    const tile = host.querySelector('[data-index="5"]') as Element;
    await act(() => {
      pointer('pointerdown', tile, 0);
      pointer('pointerup', tile, 40);
    });
    expect(store.play.value?.marks[5]).toBe(1);
    expect(host.querySelectorAll('.cross')).toHaveLength(1);
  });

  it('the context menu (a long press on a phone) is blocked so it cannot cover the board', async () => {
    const { App } = setup();
    await act(() => render(<App />, host));
    const e = new Event('contextmenu', { bubbles: true, cancelable: true });
    host.querySelector('[data-index="3"]')?.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });
});

describe('the board takes keyboard input', () => {
  const key = (el: Element, k: string, init: object = {}): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(e);
    return e;
  };

  it('arrows move the one tab stop, and the used keys are not left to the browser', async () => {
    const { App, input } = setup();
    await act(() => render(<App />, host));
    const grid = host.querySelector('[role=grid]') as Element;
    await act(() => {
      expect(key(grid, 'ArrowRight').defaultPrevented).toBe(true);
      key(grid, 'ArrowDown');
    });
    expect(input.focused.value).toBe(5);
    const tabbable = [...host.querySelectorAll('.tile')].filter((t) => t.getAttribute('tabindex') === '0');
    expect(tabbable.map((t) => t.getAttribute('data-index'))).toEqual(['5']);
    expect(key(grid, 'q').defaultPrevented).toBe(false);
  });

  it('Enter scratches the focused square', async () => {
    const { App, store } = setup();
    await act(() => render(<App />, host));
    await act(() => {
      key(host.querySelector('[role=grid]') as Element, 'Enter');
    });
    expect(store.play.value?.marks[0]).toBe(1);
  });
});


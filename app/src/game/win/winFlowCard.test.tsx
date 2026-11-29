import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator } from '../../brand/anim';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createNav } from '../nav';
import { createGameStore } from '../store/store';
import { useWinFlow } from './useWinFlow';

// Golden level 1 (4x4): solution [2, 0, 3, 1].
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
let host: HTMLElement;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  render(null, host);
  host.remove();
  vi.useRealTimers();
});

describe('Next level after a milestone level', () => {
  it('replaces the results with the milestone card instead of leaving the results on top of it', async () => {
    const store = createGameStore({
      persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    });
    const nav = createNav({ minimize: () => undefined });
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 1 });
    function Host() {
      const flow = useWinFlow({ store, nav, animator: createAnimator(), loadScene: () => Promise.resolve(null), reducedMotion: () => true });
      return <div>{flow.sheets}</div>;
    }
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<Host />, host));
    for (let row = 0; row < 4; row += 1) await act(() => store.longPress(row * 4 + (PUZZLE.solution[row] ?? 0)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    const next = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Next level');
    expect(next).toBeTruthy();
    await act(() => next?.click());
    const dialogs = [...host.querySelectorAll('[role=dialog]')];
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]?.textContent).toContain('first level is done');
  });
});

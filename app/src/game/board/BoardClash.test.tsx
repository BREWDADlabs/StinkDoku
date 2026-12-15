import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { createAnimator } from '../../brand/anim';
import type { Puzzle } from '../../core/puzzle';
import { Board } from './Board';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

describe('the clash outline on the board', () => {
  it('cells in clashCells get the clash class, and no other cell does', async () => {
    const animator = createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }), decode: async () => true, reducedMotion: () => true, requestFrame: () => 1, cancelFrame: () => undefined });
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<Board puzzle={PUZZLE} marks={Array(16).fill(0)} animator={animator} clashCells={[2, 9]} />, host));
    expect([...host.querySelectorAll('.clash')].map((t) => t.getAttribute('data-index'))).toEqual(['2', '9']);
  });
});

import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { cellLabel } from '../../core/a11y';
import { CLAW, DRAGON, EMPTY, type Mark } from '../../core/board';
import { levelPuzzle } from '../../core/levels';
import { createAnimator } from '../../brand/anim';
import { dragonSrc } from '../../brand/dragons';
import { Board, type BoardProps } from './Board';

// A chain hint's imagined dragons and its dead end, as the board draws them.
let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

const stillAnimator = createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });
const PUZZLE = levelPuzzle(40); // 6x6
const blank = (): Mark[] => Array<Mark>(PUZZLE.n * PUZZLE.n).fill(EMPTY);
const tile = (i: number): HTMLElement => host.querySelector(`[data-index="${i}"]`) as HTMLElement;
const CHAIN = { rows: [2], cols: [], regions: [], deadEnd: true, ghosts: [{ cell: 0, order: 0 }, { cell: 20, order: 1 }, { cell: 33, order: 2 }] };

async function mount(props: Partial<BoardProps> = {}): Promise<void> {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<Board puzzle={PUZZLE} marks={blank()} animator={stillAnimator} {...props} />, host));
}

describe('a chain hint on the board', () => {
  it('draws the area dragon as a ghost on each forced square, numbered in order, and a "?" on the supposed square', async () => {
    await mount({ hintCells: [0], highlight: CHAIN });
    const ghosts = [...host.querySelectorAll('.ghost')];
    expect(ghosts.map((g) => [g.closest('[data-index]')?.getAttribute('data-index'), g.querySelector('b')?.textContent])).toEqual([['0', '?'], ['20', '1'], ['33', '2']]);
    expect(tile(0).querySelector('.ghost')?.classList.contains('ghost-if')).toBe(true);
    expect(tile(20).querySelector('.ghost')?.classList.contains('ghost-if')).toBe(false);
    for (const i of [0, 20, 33]) expect(tile(i).querySelector('.ghost img')?.getAttribute('src')).toBe(dragonSrc(PUZZLE.regions[i] as number));
  });

  it('a ghost is only a picture: hidden from screen readers, no focus, and the square is still announced as empty', async () => {
    await mount({ hintCells: [0], highlight: CHAIN });
    for (const g of host.querySelectorAll('.ghost')) {
      expect(g.getAttribute('aria-hidden')).toBe('true');
      expect(g.tagName).toBe('SPAN');
      expect(g.querySelector('button, a, [tabindex]')).toBeNull();
    }
    const n = PUZZLE.n;
    expect(tile(20).getAttribute('aria-label')).toBe(cellLabel(Math.floor(20 / n), 20 % n, EMPTY, PUZZLE.regions[20] as number));
    expect(tile(0).getAttribute('aria-label')).toBe(cellLabel(0, 0, EMPTY, PUZZLE.regions[0] as number, 'point'));
    expect(tile(20).classList.contains('success')).toBe(false);
    expect(host.querySelectorAll('.dragon')).toHaveLength(0); // no real dragon was drawn
    expect(host.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  });

  it('tints the dead end with its own class and leaves the soft outline of other hints alone', async () => {
    await mount({ highlight: CHAIN });
    expect([...host.querySelectorAll('.hint-dead')].map((t) => t.getAttribute('data-index'))).toEqual(['12', '13', '14', '15', '16', '17']);
    expect(host.querySelectorAll('.hint-soft')).toHaveLength(0);
    render(null, host);
    host.remove();
    await mount({ highlight: { rows: [2], cols: [], regions: [] } });
    expect(host.querySelectorAll('.hint-soft')).toHaveLength(6);
    expect(host.querySelectorAll('.hint-dead')).toHaveLength(0);
    expect(host.querySelectorAll('.ghost')).toHaveLength(0);
  });

  it('never draws a ghost over a real dragon, and a claw square keeps its claw', async () => {
    const marks = blank();
    marks[20] = DRAGON;
    marks[33] = CLAW;
    await mount({ marks, highlight: CHAIN });
    expect(tile(20).querySelector('.ghost')).toBeNull();
    expect(tile(20).querySelector('.dragon')).not.toBeNull();
    expect(tile(33).querySelector('.cross')).not.toBeNull();
  });
});

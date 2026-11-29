import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { cellLabel, patternClass } from '../../core/a11y';
import { CLAW, DRAGON, EMPTY, type Mark } from '../../core/board';
import { borderWidths, regionEdges } from '../../core/edges';
import { levelPuzzle } from '../../core/levels';
import { createAnimator } from '../../brand/anim';
import { Board, type BoardProps } from './Board';

let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

// An animator whose sheets never load, so dragons show their still picture and no network is touched.
const stillAnimator = createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });
const PUZZLE = levelPuzzle(40); // 6x6
const flat = (el: Element | null): string => (el?.getAttribute('style') ?? '').replace(/\s+/g, '');
const blank = (): Mark[] => Array<Mark>(PUZZLE.n * PUZZLE.n).fill(EMPTY);

async function mount(props: Partial<BoardProps> = {}): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<Board puzzle={PUZZLE} marks={blank()} animator={stillAnimator} {...props} />, host));
  return host;
}

describe('structure and labels', () => {
  it('is grid > row > gridcell with the counts and indexes', async () => {
    await mount();
    const grid = host.querySelector('[role=grid]') as HTMLElement;
    expect(grid.getAttribute('aria-rowcount')).toBe('6');
    expect(grid.getAttribute('aria-colcount')).toBe('6');
    const rows = grid.querySelectorAll('[role=row]');
    expect(rows).toHaveLength(6);
    expect(rows[2]?.getAttribute('aria-rowindex')).toBe('3');
    for (const row of rows) expect(row.querySelectorAll('[role=gridcell]')).toHaveLength(6);
    expect(rows[2]?.querySelectorAll('[role=gridcell]')[4]?.getAttribute('aria-colindex')).toBe('5');
    expect(host.querySelectorAll('button.tile')).toHaveLength(36);
  });

  it('every cell is labeled with its row, column, state and area', async () => {
    const marks = blank();
    marks[7] = CLAW;
    marks[10] = DRAGON;
    await mount({ marks });
    const cell = (i: number): Element | null => host.querySelector(`[data-index="${i}"]`);
    expect(cell(0)?.getAttribute('aria-label')).toBe(cellLabel(0, 0, 0, PUZZLE.regions[0] as number));
    expect(cell(7)?.getAttribute('aria-label')).toContain('marked');
    expect(cell(10)?.getAttribute('aria-label')).toContain('dragon');
    expect(cell(10)?.getAttribute('aria-label')).toMatch(/^Row 2, column 5, dragon, colored area \d+$/);
  });

  it('only one cell is in the tab order (roving tabindex)', async () => {
    await mount({ focused: 9 });
    const tabbable = [...host.querySelectorAll('.tile')].filter((t) => t.getAttribute('tabindex') === '0');
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]?.getAttribute('data-index')).toBe('9');
    await mount();
    expect(host.querySelector('[data-index="0"]')?.getAttribute('tabindex')).toBe('0');
  });
});

describe('colors, patterns and borders', () => {
  it('each cell takes its area color from the region tokens', async () => {
    await mount();
    for (const i of [0, 5, 20, 35]) {
      const reg = PUZZLE.regions[i] as number;
      expect(flat(host.querySelector(`[data-index="${i}"]`))).toContain(`--cell:var(--region-${reg % 9})`);
    }
  });

  it('each area has its own pattern class, and the textures show only when the setting is on', async () => {
    await mount();
    expect(host.querySelector('.board')?.classList.contains('patterns')).toBe(false);
    const tile = host.querySelector(`[data-index="3"]`) as HTMLElement;
    expect(tile.classList.contains(patternClass(PUZZLE.regions[3] as number))).toBe(true);
    await act(() => render(<Board puzzle={PUZZLE} marks={blank()} patterns animator={stillAnimator} />, host));
    expect(host.querySelector('.board')?.classList.contains('patterns')).toBe(true);
  });

  it('borders are part of each cell (a --bw width per cell) and corners are small blocks, with no overlay line', async () => {
    await mount();
    let corners = 0;
    for (let i = 0; i < 36; i++) {
      const e = regionEdges(i, 6, PUZZLE.regions);
      expect(flat(host.querySelector(`[data-index="${i}"]`))).toContain(`--bw:${borderWidths(e).replace(/\s+/g, '')}`);
      corners += Object.values(e.corners).filter(Boolean).length;
    }
    expect(host.querySelectorAll('i.rc')).toHaveLength(corners);
    expect(host.querySelector('svg, canvas, [class*=overlay], [class*=line]')).toBeNull();
  });
});

describe('marks and shading', () => {
  it('a claw shows the scratch picture and a dragon shows its still, both hidden from assistive tech', async () => {
    const marks = blank();
    marks[1] = CLAW;
    marks[8] = DRAGON;
    await mount({ marks });
    expect(host.querySelectorAll('.cross')).toHaveLength(1);
    expect(host.querySelector('.cross')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelectorAll('.dragon')).toHaveLength(1);
    expect(host.querySelector('[data-index="8"] img')?.getAttribute('alt')).toBe('');
    expect(host.querySelector('[data-index="8"]')?.classList.contains('success')).toBe(true);
  });

  it('auto-shade marks empty squares in the row, column and area of a placed dragon', async () => {
    const marks = blank();
    const d = 14; // row 2, column 2
    marks[d] = DRAGON;
    marks[15] = CLAW;
    await mount({ marks, autoShade: true });
    const n = PUZZLE.n;
    for (let i = 0; i < n * n; i++) {
      const shouldShade = i !== d && marks[i] === EMPTY && (Math.floor(i / n) === 2 || i % n === 2 || PUZZLE.regions[i] === PUZZLE.regions[d]);
      expect(host.querySelector(`[data-index="${i}"]`)?.classList.contains('blocked'), `cell ${i}`).toBe(shouldShade);
    }
  });

  it('auto-shade off shades nothing', async () => {
    const marks = blank();
    marks[14] = DRAGON;
    await mount({ marks, autoShade: false });
    expect(host.querySelectorAll('.blocked')).toHaveLength(0);
  });

  it('hint cells glow and a new dragon pops in', async () => {
    const marks = blank();
    marks[2] = DRAGON;
    await mount({ marks, hintCells: [5, 6], popIndex: 2 });
    expect([...host.querySelectorAll('.hinted')].map((t) => t.getAttribute('data-index'))).toEqual(['5', '6']);
    expect(host.querySelector('[data-index="2"]')?.classList.contains('pop')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import type { Hint } from '../../core/hints';
import { deadEndWords, hintText, hintWhere } from './hintText';

type End = { kind: 'row' | 'col' | 'region'; index: number };
const chain = (forcedShown: number, forcedTotal: number, deadEnd: End): Hint => ({
  kind: 'step', cells: [0], highlight: { rows: [], cols: [], regions: [], cells: [0] }, technique: 'chain', placement: false,
  textKey: `hint.chain.${forcedTotal > 2 ? 'many' : forcedTotal}`, why: { forcedShown, forcedTotal, deadEnd },
});
const COL: End = { kind: 'col', index: 1 };

describe('the chain hint sentence', () => {
  it('nothing forced: the supposed dragon alone empties the line', () => {
    expect(hintText(chain(0, 0, COL))).toBe('A dragon here would leave column 2 with no place left. So this square is out.');
  });

  it('one forced dragon', () => {
    expect(hintText(chain(1, 1, COL))).toBe('A dragon here would force a dragon at 1. Then column 2 has no place left, so this square is out.');
  });

  it('two forced dragons', () => {
    expect(hintText(chain(2, 2, COL))).toBe('A dragon here would force dragons at 1 and 2. Then column 2 has no place left, so this square is out.');
  });

  it('many forced dragons: the numbers on the board, and "first" when the board cannot show them all', () => {
    expect(hintText(chain(3, 3, COL))).toBe('A dragon here would force dragons at 1 to 3. Then column 2 has no place left, so this square is out.');
    expect(hintText(chain(4, 4, COL))).toBe('A dragon here would force dragons at 1 to 4. Then column 2 has no place left, so this square is out.');
    expect(hintText(chain(4, 7, COL))).toBe('A dragon here would force dragons at 1 to 4 first. Then column 2 has no place left, so this square is out.');
  });

  it('names a row or column by its number, and a color only when the dead end is a color area', () => {
    expect(deadEndWords({ kind: 'row', index: 2 })).toBe('row 3');
    expect(deadEndWords({ kind: 'col', index: 0 })).toBe('column 1');
    expect(deadEndWords({ kind: 'region', index: 0 })).toBe('the peach area');
    expect(hintText(chain(2, 2, { kind: 'row', index: 2 }))).toBe('A dragon here would force dragons at 1 and 2. Then row 3 has no place left, so this square is out.');
    expect(hintText(chain(1, 1, { kind: 'region', index: 0 }))).toBe('A dragon here would force a dragon at 1. Then the peach area has no place left, so this square is out.');
    expect(hintText(chain(0, 0, { kind: 'region', index: 4 }))).toBe('A dragon here would leave the rose area with no place left. So this square is out.');
  });

  it('every variant is at most two short sentences: no em dash, no blank left unfilled', () => {
    for (const [shown, total] of [[0, 0], [1, 1], [2, 2], [3, 3], [4, 9]] as const) {
      const text = hintText(chain(shown, total, { kind: 'region', index: 9 }));
      expect(text).not.toMatch(/—|\{|undefined/);
      expect(text.split('. ').length).toBeLessThanOrEqual(2);
      expect(text.length).toBeLessThanOrEqual(125);
    }
  });

  it('a chain hint kept from before the numbers (no count) still reads whole', () => {
    const old = { ...chain(0, 6, { kind: 'row', index: 2 }), why: { forcedRegions: [4, 8], forcedTotal: 6, deadEnd: { kind: 'row', index: 2 } } } as unknown as Hint;
    expect(hintText(old)).toBe('A dragon here would force dragons at 1 to 4 first. Then row 3 has no place left, so this square is out.');
  });
});

describe('where a hint points, for a screen reader', () => {
  const base = { kind: 'step' as const, highlight: { rows: [] as number[], cols: [] as number[], regions: [] as number[], cells: [] as number[] }, textKey: 'hint.single' };
  it('names the squares by row and column, and the imagined dragons by their numbers', () => {
    expect(hintWhere({ ...base, cells: [7] }, 6)).toBe('Square: row 2, column 2.');
    expect(hintWhere({ ...base, cells: [0, 13] }, 6)).toBe('Squares: row 1, column 1; row 3, column 2.');
    const ghosts = [{ cell: 7, order: 0 }, { cell: 14, order: 1 }, { cell: 21, order: 2 }];
    expect(hintWhere({ ...base, cells: [7], highlight: { ...base.highlight, ghosts } }, 6)).toBe(
      'Square: row 2, column 2. Imagined dragons: 1 at row 3, column 3; 2 at row 4, column 4.',
    );
  });
  it('lists at most six squares, then says how many more', () => {
    expect(hintWhere({ ...base, cells: [0, 1, 2, 3, 4, 5, 6, 7] }, 6)).toBe(
      'Squares: row 1, column 1; row 1, column 2; row 1, column 3; row 1, column 4; row 1, column 5; row 1, column 6; and 2 more.',
    );
  });
});

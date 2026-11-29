import { describe, it, expect } from 'vitest';
import { cellLabel, markName, patternClass, PATTERN_COUNT } from './a11y';

describe('board cell labels', () => {
  it('names the three mark states', () => {
    expect(markName(0)).toBe('empty');
    expect(markName(1)).toBe('marked');
    expect(markName(2)).toBe('dragon');
  });

  it('announces 1-based row and column, state and colored area', () => {
    expect(cellLabel(2, 4, 0, 1)).toBe('Row 3, column 5, empty, colored area 2');
    expect(cellLabel(0, 0, 1, 0)).toBe('Row 1, column 1, marked, colored area 1');
    expect(cellLabel(0, 4, 0, 2, 'point')).toBe('Row 1, column 5, empty, colored area 3, hinted square');
    expect(cellLabel(1, 1, 0, 2, 'scratch')).toBe('Row 2, column 2, empty, colored area 3, hinted square, scratch it out');
    expect(cellLabel(3, 3, 2, 3)).toBe('Row 4, column 4, dragon, colored area 4');
  });

  it('changes only the state word when a cell is tapped', () => {
    const states = [0, 1, 2].map(m => cellLabel(1, 2, m, 0));
    expect(new Set(states).size).toBe(3);
    for (const s of states) expect(s.startsWith('Row 2, column 3, ')).toBe(true);
  });
});

describe('patternClass (color-blind patterns)', () => {
  it('gives each palette color its own texture class', () => {
    const set = new Set(Array.from({ length: PATTERN_COUNT }, (_, i) => patternClass(i)));
    expect(set.size).toBe(PATTERN_COUNT);
  });
  it('wraps for boards with more regions than textures', () => {
    expect(patternClass(PATTERN_COUNT)).toBe('p0');
    expect(patternClass(PATTERN_COUNT + 3)).toBe('p3');
  });
});

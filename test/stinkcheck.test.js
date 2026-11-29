import { describe, it, expect } from 'vitest';
import {
  findColumns, parseFile, renameDigit, digitCanBeDragon, checkRow, playOrder, renderCsv, parseArgs,
} from '../tools/stinkcheck.mjs';
import { countSolutions, parseGrid, gridString, dragonsApart, isValidSudoku, KING, CELLS } from '../tools/sudoku/engine.mjs';
import { makePuzzle } from '../tools/make-sudoku-sample.mjs';
import { rng } from '../src/shared/puzzle.js';

const row = (givens, solution, id = 'X1') => ({ line: 2, id, givens, solution });

describe('columns', () => {
  it('finds the Kaggle-style and delivery-style headers', () => {
    expect(findColumns(['id', 'tier', 'quizzes', 'solutions'])).toMatchObject({ id: 0, givens: 2, solution: 3 });
    expect(findColumns(['Puzzle', 'Solution'])).toMatchObject({ id: -1, givens: 0, solution: 1 });
  });
  it('rejects a file with no givens column', () => {
    expect(() => findColumns(['id', 'solution'])).toThrow(/givens column/);
  });
  it('uses a row number when there is no id column', () => {
    const { rows } = parseFile('puzzle,solution\n' + '0'.repeat(81) + ',' + '1'.repeat(81) + '\n');
    expect(rows[0].id).toBe('row2');
  });
});

describe('renaming', () => {
  it('swaps two digits and is its own inverse', () => {
    const a = [1, 2, 3, 0, 9];
    expect(renameDigit(a, 5)).toEqual([5, 2, 3, 0, 9]);
    expect(renameDigit(renameDigit(a, 7), 7)).toEqual(a);
    expect(renameDigit([1, 4], 4)).toEqual([4, 1]);
  });
});

describe('checkRow', () => {
  it('accepts puzzles that are unique under plain Sudoku, with no Dragon rule needed', () => {
    const random = rng(21);
    let tested = 0;
    for (let t = 0; t < 200 && tested < 15; t++) {
      const sol = countSolutions(Array(CELLS).fill(0), { dragon: false, limit: 1, random }).first;
      const givens = sol.slice();
      const order = Array.from({ length: CELLS }, (_, i) => i).sort(() => random() - 0.5);
      for (const c of order) {
        const keep = givens[c]; givens[c] = 0;
        if (countSolutions(givens, { dragon: false, limit: 2 }).count !== 1) givens[c] = keep;
      }
      if (!digitCanBeDragon(sol, 1) && ![2,3,4,5,6,7,8,9].some((d) => digitCanBeDragon(sol, d))) continue;
      const r = checkRow(row(gridString(givens), gridString(sol)));
      expect(r.status).toBe('ok');
      expect(r.needsRule).toBe(false);
      tested++;
    }
    expect(tested).toBeGreaterThan(0);
  });

  it('accepts generated Dragon puzzles and records the flag correctly', () => {
    const random = rng(4);
    for (let i = 0; i < 40; i++) {
      const { givens, solution } = makePuzzle(random, 26);
      const r = checkRow(row(gridString(givens), gridString(solution)));
      expect(r.status).toBe('ok');
      const plain = countSolutions(givens, { dragon: false, limit: 2 }).count;
      expect(r.needsRule).toBe(plain !== 1);
      const renamed = parseGrid(r.solution);
      expect(dragonsApart(renamed)).toBe(true);
      expect(isValidSudoku(renamed)).toBe(true);
      expect(countSolutions(parseGrid(r.givens), { limit: 2 }).count).toBe(1);
    }
  });

  it('fails lines with a wrong solution, wrong length, or a given that contradicts it', () => {
    const { givens, solution } = makePuzzle(rng(9), 26);
    expect(checkRow(row('1'.repeat(10), gridString(solution))).reason).toMatch(/givens must be 81/);
    expect(checkRow(row(gridString(givens), '1'.repeat(81))).reason).toMatch(/solution must|not a valid/);
    const wrong = givens.slice(); const at = wrong.findIndex((v) => v === 0);
    wrong[at] = (solution[at] % 9) + 1;
    expect(checkRow(row(gridString(wrong), gridString(solution))).reason).toMatch(/does not match/);
  });

  it('fails a puzzle with several answers even with the Dragon rule', () => {
    const sol = parseGrid('123456789456789123789123456234567891567891234891234567345678912678912345912345678');
    const r = checkRow(row('0'.repeat(81), gridString(sol)));
    expect(r.status).toBe('failed');
    expect(r.reason).toMatch(/more than one answer/);
  });
});

describe('output and arguments', () => {
  it('writes the play order and the header', () => {
    const { givens, solution } = makePuzzle(rng(12), 26);
    const ok = [checkRow(row(gridString(givens), gridString(solution), 'B')), checkRow(row(gridString(givens), gridString(solution), 'A'))];
    const lines = renderCsv(playOrder(ok)).trim().split('\n');
    expect(lines[0].split(',')).toHaveLength(12);
    expect(lines[1].split(',')[1]).toBe('A');
  });
  it('parses options', () => {
    expect(parseArgs(['f.csv', '--require-dragon', '--limit', '50'])).toMatchObject({ file: 'f.csv', requireDragon: true, limit: 50 });
    expect(parseArgs([]).error).toMatch(/CSV/);
    expect(parseArgs(['f.csv', '--limit', '0']).error).toMatch(/--limit/);
  });
});

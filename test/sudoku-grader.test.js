import { describe, it, expect } from 'vitest';
import {
  UNITS, PEERS, KING, KING_EXTRA, parseGrid, gridString, isValidSudoku, dragonsApart, givensMatch,
  countSolutions, grade, TECHNIQUES, MAX_TIER,
} from '../tools/sudoku/engine.mjs';
import {
  parseArgs, parseCsv, checkRow, gradeAll, playOrder, summarise, renderGraded, renderReport,
  defaultOutputs, OUT_HEADER,
} from '../tools/grade-sudoku.mjs';
import { makeSample, HEADER } from '../tools/make-sudoku-sample.mjs';

const SAMPLE = makeSample(40, 3);
const PARSED = parseCsv(SAMPLE);
const RESULTS = gradeAll(PARSED.rows);
const first = PARSED.rows[0].fields;
const row = (fields, line = 2) => ({ line, fields: { id: 'T1', tier: '', rating: '', needs_dragon_rule: '', ...fields }, extra: false });

describe('board tables', () => {
  it('has 27 units of 9, 20 peers per cell and 3-8 touching cells', () => {
    expect(UNITS).toHaveLength(27);
    expect(UNITS.every((u) => u.length === 9)).toBe(true);
    expect(PEERS.every((p) => p.length === 20)).toBe(true);
    expect(KING[0]).toEqual([1, 9, 10]);
    expect(KING[40]).toHaveLength(8);
  });
  it('the Dragon rule only adds diagonal neighbours in another box', () => {
    expect(KING_EXTRA[2]).toEqual([12]); // r0c2 touches r1c3 across the box edge
    expect(KING_EXTRA[10]).toEqual([]); // r1c1 is box-centre-adjacent only
    expect(KING_EXTRA[20]).toEqual([12, 28, 30]); // box corner r2c2 -> r1c3, r3c1, r3c3
  });
});

describe('plain checks', () => {
  it('parses 81-character grids', () => {
    expect(parseGrid('0'.repeat(81))).toHaveLength(81);
    expect(parseGrid('.'.repeat(81)).every((v) => v === 0)).toBe(true);
    expect(parseGrid('0'.repeat(80))).toBeNull();
    expect(parseGrid('0'.repeat(81), { allowEmpty: false })).toBeNull();
    expect(gridString(parseGrid(first.givens))).toBe(first.givens);
  });
  it('validates a solution and its Dragons', () => {
    const sol = parseGrid(first.solution);
    expect(isValidSudoku(sol)).toBe(true);
    expect(dragonsApart(sol)).toBe(true);
    expect(givensMatch(parseGrid(first.givens), sol)).toBe(true);
    const swapped = sol.slice(); [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    expect(isValidSudoku(swapped)).toBe(false);
  });
});

describe('countSolutions', () => {
  it('counts an empty board as many and a full board as one', () => {
    expect(countSolutions(Array(81).fill(0)).count).toBe(2);
    expect(countSolutions(parseGrid(first.solution)).count).toBe(1);
  });
  it('rejects givens that already break a rule', () => {
    const g = Array(81).fill(0); g[0] = 1; g[10] = 1; // same box
    expect(countSolutions(g).count).toBe(0);
    const t = Array(81).fill(0); t[2] = 1; t[12] = 1; // touching across a box edge
    expect(countSolutions(t).count).toBe(0);
    expect(countSolutions(t, { dragon: false, limit: 1 }).count).toBe(1);
  });
});

describe('sample puzzles', () => {
  it('are deterministic and use the delivery header', () => {
    expect(makeSample(3, 9)).toBe(makeSample(3, 9));
    expect(SAMPLE.split('\n')[0]).toBe(HEADER);
  });
  it('every sample has one solution and grades soundly', () => {
    for (const r of PARSED.rows) {
      const givens = parseGrid(r.fields.givens), solution = parseGrid(r.fields.solution);
      expect(countSolutions(givens).count).toBe(1);
      const g = grade(givens, solution);
      expect(g.sound).toBe(true);
    }
    expect(RESULTS.every((r) => r.status === 'ok' || r.status === 'dropped')).toBe(true);
  });
  it('includes puzzles that need the Dragon rule and ones that do not', () => {
    const ok = RESULTS.filter((r) => r.status === 'ok');
    expect(ok.some((r) => r.needsDragon)).toBe(true);
    expect(ok.some((r) => !r.needsDragon)).toBe(true);
  });
  it('a puzzle that needs the Dragon rule cannot be solved by the grader with it switched off', () => {
    // Plain-Sudoku uniqueness fails, so a logic grader without the rule could never finish it;
    // ours finishes it only because it uses dragon_* steps or contradiction (which uses the rule).
    const needs = RESULTS.filter((r) => r.status === 'ok' && r.needsDragon);
    expect(needs.length).toBeGreaterThan(0);
    for (const r of needs) expect(r.result.dragonSteps + r.result.steps.contradiction).toBeGreaterThan(0);
  });
});

describe('grade', () => {
  it('gives a tier and the hardest technique for solved puzzles', () => {
    for (const r of RESULTS.filter((x) => x.status === 'ok')) {
      expect(r.result.tier).toBeGreaterThanOrEqual(1);
      expect(r.result.tier).toBeLessThanOrEqual(MAX_TIER);
      expect(TECHNIQUES.find((t) => t.name === r.result.hardest).tier).toBe(r.result.tier);
      const score = TECHNIQUES.reduce((s, t) => s + r.result.steps[t.name] * t.weight, 0);
      expect(r.result.score).toBe(score);
    }
  });
  it('a full board needs no steps', () => {
    const sol = parseGrid(first.solution);
    const g = grade(sol, sol);
    expect(g.solved).toBe(true);
    expect(g.score).toBe(0);
  });
  it('reports a wrong solution key as unsound instead of grading it', () => {
    const givens = parseGrid(first.givens), sol = parseGrid(first.solution);
    const at = givens.findIndex((v) => v === 0);
    const wrong = sol.slice(); wrong[at] = (wrong[at] % 9) + 1;
    expect(grade(givens, wrong).sound).toBe(false);
  });
});

describe('checkRow', () => {
  it('fails malformed and invalid lines with reasons', () => {
    expect(checkRow(row({ givens: '123', solution: first.solution })).errors[0]).toMatch(/givens must be exactly 81/);
    const bad = first.solution.replace(/^(.)(.)/, '$2$1');
    expect(checkRow(row({ givens: '0'.repeat(81), solution: bad })).errors.join()).toMatch(/not a valid Sudoku/);
    const sol = parseGrid(first.solution);
    const otherGiven = first.givens.replace(/[1-9]/, (d) => String((Number(d) % 9) + 1));
    expect(checkRow(row({ givens: otherGiven, solution: first.solution })).errors.join()).toMatch(/does not match/);
    expect(checkRow(row({ givens: '0'.repeat(81), solution: first.solution })).errors[0]).toMatch(/more than one solution/);
    expect(sol).toHaveLength(81);
  });
  it('flags touching Dragons in the solution', () => {
    // Swap digits 1 and 2 in a valid solution until the 1s touch (still a valid Sudoku).
    const sol = parseGrid(first.solution);
    let touching = null;
    for (let d = 2; d <= 9 && !touching; d++) {
      const t = sol.map((v) => (v === 1 ? d : v === d ? 1 : v));
      if (!dragonsApart(t)) touching = t;
    }
    expect(touching).not.toBeNull();
    const r = checkRow(row({ givens: '0'.repeat(81), solution: gridString(touching) }));
    expect(r.errors.join()).toMatch(/Dragons \(1s\) touch/);
  });
  it('skips non-sudoku types and warns on a wrong needs_dragon_rule', () => {
    expect(checkRow(row({ type: 'classic', givens: '', solution: '' })).status).toBe('skipped');
    const r = RESULTS.find((x) => x.status === 'ok');
    const src = PARSED.rows.find((x) => x.fields.id === r.id).fields;
    const flipped = checkRow(row({ givens: src.givens, solution: src.solution, needs_dragon_rule: r.needsDragon ? '0' : '1' }));
    expect(flipped.warnings[0]).toMatch(/measured/);
  });
  it('drops puzzles that do not need the rule only with requireDragon', () => {
    const r = RESULTS.find((x) => x.status === 'ok' && !x.needsDragon);
    const src = PARSED.rows.find((x) => x.fields.id === r.id).fields;
    expect(checkRow(row(src)).status).toBe('ok');
    expect(checkRow(row(src), { requireDragon: true }).status).toBe('dropped');
  });
  it('fails duplicate ids', () => {
    const dup = gradeAll([PARSED.rows[0], { ...PARSED.rows[0], line: 99 }]);
    expect(dup[1].status).toBe('failed');
    expect(dup[1].errors).toEqual(['duplicate id']);
  });
});

describe('output', () => {
  it('play order never gets easier', () => {
    const ordered = playOrder(RESULTS.filter((r) => r.status === 'ok'));
    for (let i = 1; i < ordered.length; i++) {
      const a = ordered[i - 1].result, b = ordered[i].result;
      expect(b.tier > a.tier || (b.tier === a.tier && b.score >= a.score)).toBe(true);
    }
  });
  it('renders the graded CSV and report', () => {
    const ordered = playOrder(RESULTS.filter((r) => r.status === 'ok'));
    const csv = renderGraded(ordered).trim().split('\n');
    expect(csv[0]).toBe(OUT_HEADER);
    expect(csv).toHaveLength(ordered.length + 1);
    expect(csv[1].split(',')).toHaveLength(OUT_HEADER.split(',').length);
    const bad = gradeAll([row({ givens: '1', solution: '2' })]);
    const report = renderReport(summarise(bad), { input: 'in.csv', graded: 'in.graded.csv', wroteGraded: false });
    expect(report).toMatch(/FAILED \(1\)/);
    expect(report).toMatch(/not written/);
  });
  it('parses arguments and the header', () => {
    expect(parseArgs(['a.csv']).file).toBe('a.csv');
    expect(parseArgs([]).error).toMatch(/path/);
    expect(parseArgs(['a.csv', '--out']).error).toMatch(/--out/);
    expect(parseArgs(['a.csv', '--keep-going', '--require-dragon'])).toMatchObject({ keepGoing: true, requireDragon: true });
    expect(() => parseCsv('id,givens\n')).toThrow(/solution/);
    expect(parseCsv('﻿ID,Givens,Solution\r\nx,1,2\r\n').rows[0].fields).toEqual({ id: 'x', givens: '1', solution: '2' });
    expect(defaultOutputs('/a/b/p.csv')).toEqual({ graded: '/a/b/p.graded.csv', report: '/a/b/p.report.txt' });
  });
});

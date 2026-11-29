// Checks on the campaign table for levels 251 to 3250 (app/src/core/campaignTable2.ts, built by
// tools/build-campaign-2.mjs): its shape and size, that levels 1 to 250 are untouched, that every level is solved by
// logic alone with exactly the stored chain steps and score, and that difficulty climbs the way the table promises.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as table from '../app/src/core/campaignTable2';
import { levelPuzzle } from '../app/src/core/levels';
import { solve } from '../app/src/core/solver';

const FIRST = 251;
const LAST = 3250;
const levels = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i);
const idx = (level) => level - FIRST;
const chainOf = (level) => parseInt(table.CAMPAIGN2_CHAIN[idx(level)], 36);
const scoreOf = (level) => table.CAMPAIGN2_SCORES[idx(level)];
const key = (level) => chainOf(level) * 100 + scoreOf(level);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

describe('campaign table 2 (levels 251 to 3250)', () => {
  it('has the agreed shape and stays small', () => {
    expect(table.CAMPAIGN2_FIRST).toBe(FIRST);
    expect(table.CAMPAIGN2_LAST).toBe(LAST);
    expect(table.CAMPAIGN2_ATTEMPTS).toHaveLength(LAST - FIRST + 1);
    expect(table.CAMPAIGN2_SCORES).toHaveLength(LAST - FIRST + 1);
    expect(typeof table.CAMPAIGN2_CHAIN).toBe('string');
    expect(table.CAMPAIGN2_CHAIN).toHaveLength(LAST - FIRST + 1);
    expect(statSync('app/src/core/campaignTable2.ts').size).toBeLessThan(40 * 1024);
  });

  it('levels 1 to 250 are byte-identical to before', () => {
    const rows = JSON.parse(readFileSync('test/fixtures/levels-1-250.json', 'utf8'));
    expect(rows).toHaveLength(250);
    for (const row of rows) {
      const digest = createHash('sha256').update(JSON.stringify(levelPuzzle(row.level))).digest('hex');
      expect(digest, `level ${row.level}`).toBe(row.sha256);
    }
  }, 120_000);

  it('every level 251 to 3250 is solved by logic without guessing and matches its stored chain steps, score and tier', () => {
    for (const level of levels) {
      const p = levelPuzzle(level);
      const r = solve(p.n, p.regions);
      expect(r.solved, `level ${level} solved`).toBe(true);
      expect(r.tier, `level ${level} tier`).toBeLessThanOrEqual(4);
      expect(r.uses.chain, `level ${level} chain steps`).toBe(chainOf(level));
      expect(r.score, `level ${level} score`).toBe(scoreOf(level));
      expect(r.tier === 4, `level ${level} tier is 4 only with chain`).toBe(chainOf(level) > 0);
    }
  }, 900_000);

  it('levels 251 to 400 need sets at most (no chain)', () => {
    for (const level of range(251, 400)) expect(chainOf(level), `level ${level}`).toBe(0);
  });

  it('chain steps climb in bands of about 250 levels', () => {
    const bandMean = (a, b) => mean(range(a, b).map(chainOf));
    const m = [401, 651, 901, 1151, 1401, 1651, 1901, 2151, 2401, 2651, 2901, 3151].map((a) => bandMean(a, Math.min(LAST, a + 249)));
    expect(m[0]).toBeGreaterThan(0.5);
    expect(m[0]).toBeLessThan(1.8);
    expect(m[1]).toBeGreaterThan(1.5);
    expect(m[2]).toBeGreaterThan(2.3);
    expect(m[3]).toBeGreaterThan(3.5);
    expect(m[4]).toBeGreaterThan(4.5);
    for (let i = 1; i < m.length; i++) expect(m[i], `band ${i}`).toBeGreaterThanOrEqual(m[i - 1] - 0.5);
    expect(mean(range(1651, LAST).map(chainOf))).toBeGreaterThanOrEqual(7);
  });

  it('the baseline rises: the rolling mean of 50 levels never drops by more than a small tolerance', () => {
    const windows = [];
    for (let a = FIRST; a + 49 <= LAST; a += 50) windows.push(mean(range(a, a + 49).map(key)));
    for (let i = 1; i < windows.length; i++) expect(windows[i], `window ${i}`).toBeGreaterThanOrEqual(windows[i - 1] - 60);
    expect(windows[windows.length - 1]).toBeGreaterThan(windows[0] + 500);
  });

  it('keeps a sawtooth inside each block of 10: the end of a block is harder than its start', () => {
    const diffs = [];
    for (let a = FIRST; a + 9 <= LAST; a += 10) diffs.push(mean([a + 7, a + 8, a + 9].map(key)) - mean([a, a + 1, a + 2].map(key)));
    expect(mean(diffs)).toBeGreaterThan(0);
    expect(diffs.filter((d) => d > 0).length / diffs.length).toBeGreaterThan(0.6);
  });
});

import { describe, expect, it } from 'vitest';
import { judgeLookups } from './lookup-timing.mjs';

// The race board lookup must stay cheap (tools/race-table.test.mjs). A shared CI machine stalls now and then for a few
// milliseconds, so one slow lookup says nothing about the code. These samples stand in for 36,840 timed lookups: what
// must fail is a real slowdown, and what must pass is an ordinary slow moment or a slow machine.
const N = 36_840;
const quiet = () => Array.from({ length: N }, () => 0.002); // 2 microseconds a lookup
const withSlow = (count, ms) => quiet().map((v, i) => (i < count ? ms : v));

describe('judging timed race board lookups', () => {
  it('passes a quiet run', () => {
    expect(judgeLookups(quiet())).toEqual({ ok: true, problems: [] });
  });

  it('passes a run with one stall of 8 ms, the one that failed CI (the old "none over 5 ms" rule fails it)', () => {
    const run = withSlow(1, 8.03);
    expect(Math.max(...run)).toBeGreaterThan(5); // what the old check looked at
    expect(judgeLookups(run)).toEqual({ ok: true, problems: [] });
  });

  it('passes a handful of stalls, and a machine 20 times slower than a quiet one', () => {
    expect(judgeLookups(withSlow(20, 30)).ok).toBe(true);
    expect(judgeLookups(quiet().map((v) => v * 20)).ok).toBe(true);
  });

  it('fails when every lookup takes about 12 ms (the table is not used, or a board is made)', () => {
    const verdict = judgeLookups(quiet().map(() => 12));
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(' ')).toMatch(/average/);
  });

  it('fails when a board is made while the player waits (about 150 ms)', () => {
    expect(judgeLookups(withSlow(N, 150)).ok).toBe(false);
  });

  it('fails when 2 lookups in a hundred take 6 ms (a slow path that only some dates reach)', () => {
    const verdict = judgeLookups(withSlow(Math.round(N * 0.02), 6));
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(' ')).toMatch(/99th/);
  });

  it('has nothing to judge without samples', () => {
    expect(() => judgeLookups([])).toThrow(/no lookups/);
  });
});

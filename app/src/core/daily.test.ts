import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dailyPuzzle } from './daily';
import type { Puzzle } from './puzzle';

const golden = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/golden.json'), 'utf8')) as {
  daily: Record<string, Puzzle>;
};

// The golden boards are the old daily engine. From DAILY_V2_FROM (2026-12-01) the daily is the fair one instead, so the
// fixtures are checked against the old engine directly (from = null), which must never change.
describe('dailyPuzzle (the old engine)', () => {
  for (const [date, fixture] of Object.entries(golden.daily)) {
    it(`${date} matches the frozen daily board`, () => {
      expect(dailyPuzzle(date, null)).toEqual(fixture);
    });
  }
});

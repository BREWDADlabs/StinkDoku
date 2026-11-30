// The server looks the race board up in a table made ahead of time (src/worker/raceBoards.js) and never makes one
// while a player waits: making a Sunday board costs about 150 ms of work and a request is allowed about 10 ms.
// These checks prove the table is exactly what raceDaily makes, that every board in it is a fair graded board, and
// that a lookup is cheap and cannot reach the generator.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { boardShape, dailySize, inGrade, raceDaily } from '../app/src/core/daily';
import { countSolutions } from '../app/src/core/puzzle';
import { boardFaults, boardText, datesBetween } from '../app/src/core/shipped';
import { storedRaceBoard } from '../src/worker/race-board.js';
import { RACE_TABLE, RACE_TABLE_FIRST } from '../src/worker/raceBoards.js';
import { judgeLookups } from './lookup-timing.mjs';

const LAST = '2036-12-31';
const dates = datesBetween(RACE_TABLE_FIRST, LAST);
const frozen = JSON.parse(readFileSync('test/fixtures/shipped-boards.json', 'utf8'));

describe('the race board table (2026-12-01 to 2036-12-31)', () => {
  it('holds one board for every date, 3,684 in all, and none outside', () => {
    expect(RACE_TABLE_FIRST).toBe('2026-12-01');
    expect(RACE_TABLE).toHaveLength(dates.length);
    expect(dates).toHaveLength(3684);
    for (const date of ['2026-11-30', '2037-01-01', '2026-12-1', 'tomorrow', '', null, undefined, 20261201]) {
      expect(storedRaceBoard(date)).toBeNull();
    }
  });

  it('starts with the frozen race boards of the fixture, character for character', () => {
    expect(frozen.raceGraded.length).toBeGreaterThan(300);
    expect(RACE_TABLE.slice(0, frozen.raceGraded.length)).toEqual(frozen.raceGraded);
  });

  it('every board is the right size, has one solution (the stored one), is in its grade, and no board is used twice', () => {
    const faults = [];
    const seen = new Set();
    dates.forEach((date, i) => {
      const stored = storedRaceBoard(date);
      const p = stored.puzzle;
      if (boardText(p) !== RACE_TABLE[i]) faults.push(`${date}: the lookup does not give the table's board`);
      if (stored.engine !== 2 || p.n !== dailySize(date) || p.regions.length !== p.n * p.n) faults.push(`${date}: wrong engine or size`);
      const found = countSolutions(p.n, p.regions, 2);
      if (found.count !== 1 || found.first.join() !== p.solution.join()) faults.push(`${date}: not exactly the one stored solution`);
      if (!inGrade(date, p)) faults.push(`${date}: outside the day's grade`);
      faults.push(...boardFaults(p).map((f) => `${date}: ${f}`));
      const shape = boardShape(p.regions);
      if (seen.has(shape)) faults.push(`${date}: a board used before`);
      seen.add(shape);
    });
    expect(faults).toEqual([]);
  }, 300_000);

  it('is what raceDaily makes: every 40th date past the fixture, and the last one, made again and compared', () => {
    // The fixture's dates are made again in app/src/core/shipped.test.ts; `node tools/make-race-table.mjs` checks every date.
    const sample = dates.filter((_, i) => i >= frozen.raceGraded.length && i % 40 === 0).concat(LAST);
    expect(sample.length).toBeGreaterThan(80);
    for (const date of sample) expect(`${date} ${boardText(raceDaily(date).puzzle)}`).toBe(`${date} ${boardText(storedRaceBoard(date).puzzle)}`);
  }, 300_000);

  it('a lookup takes far less than 10 ms: all 3,684 dates, ten times over, average under 0.1 ms and 99 in a hundred under 5 ms', () => {
    for (const date of dates) storedRaceBoard(date); // warm up, so the first call's one-time cost is not measured
    const samples = [];
    for (let round = 0; round < 10; round++) {
      for (const date of dates) {
        const t = performance.now();
        storedRaceBoard(date);
        samples.push(performance.now() - t);
      }
    }
    // Judged by tools/lookup-timing.mjs: one slow moment on a shared machine is not a slow lookup.
    expect(judgeLookups(samples).problems).toEqual([]);
  });

  it('the lookup cannot reach the generator or the solver: it imports the table and nothing else', () => {
    const source = readFileSync('src/worker/race-board.js', 'utf8');
    expect(source.match(/^import .*$/gm)).toEqual(["import { RACE_TABLE, RACE_TABLE_FIRST } from './raceBoards.js';"]);
    expect(readFileSync('src/worker/raceBoards.js', 'utf8')).not.toMatch(/^import /m);
  });

  it('the server makes a race board in one place only, and only after the lookup finds nothing', () => {
    const source = readFileSync('src/worker/daily.js', 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(source.match(/\bmake\(/g)).toHaveLength(1);
    expect(source).toContain('storedRaceBoard(date) ?? make(date)');
    expect(source).not.toMatch(/raceDaily\(/); // named only as the default maker, never called directly
    expect(source).not.toMatch(/dailyPuzzle|gradedDaily|fairDaily|generate\(/);
  });
});

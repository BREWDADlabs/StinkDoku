import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { levelPuzzle } from './levels';
import { generate } from './puzzle';
import { hashString } from './rng';
import { rateLogic } from './solver';

// Digests recorded from the legacy JavaScript client by tools/make-parity-fixture.mjs. They prove that the
// generator, the campaign levels and the grader still give exactly the boards and grades that client gave.
interface ParityFile {
  version: number;
  generate: { n: number; seed: number; sha256: string }[];
  levelPuzzle: { level: number; sha256: string }[];
  rateLogic: { level: number; sha256: string }[];
}

const parity = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/parity.json'), 'utf8')) as ParityFile;
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

describe('parity fixture (digests recorded from the old JavaScript)', () => {
  it('has the expected counts', () => {
    expect(parity.generate).toHaveLength(2000);
    expect(parity.levelPuzzle).toHaveLength(300);
    expect(parity.rateLogic).toHaveLength(247);
  });

  it('generate() digests match for every row', () => {
    for (const row of parity.generate) {
      expect(digest(generate(row.n, row.seed))).toBe(row.sha256);
    }
  }, 300_000);

  it('seeds are the documented ones', () => {
    expect(parity.generate[0]?.seed).toBe(hashString('parity-5-0'));
  });

  it('levelPuzzle digests match (levels 1 to 250; above 250 the boards are deliberately fair)', () => {
    for (const row of parity.levelPuzzle.filter((r) => r.level <= 250)) {
      expect(digest(levelPuzzle(row.level)), `level ${row.level}`).toBe(row.sha256);
    }
  }, 120_000);

  it('rateLogic digests match (levels 4 to 250)', () => {
    // The digests come from the legacy engine, which has no chain technique: the chain count is left out
    // of the digest and checked to be zero instead (levels 4-250 never need chain).
    for (const row of parity.rateLogic) {
      const p = levelPuzzle(row.level);
      const { solved, tier, score, uses } = rateLogic(p.n, p.regions);
      expect(uses.chain, `level ${row.level} chain`).toBe(0);
      expect(digest({ solved, tier, score, uses: { single: uses.single, line: uses.line, reach: uses.reach, set: uses.set } }), `level ${row.level}`).toBe(row.sha256);
    }
  }, 120_000);
});

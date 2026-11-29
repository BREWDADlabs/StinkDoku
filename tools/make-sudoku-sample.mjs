#!/usr/bin/env node
// Make a sample Dragon Sudoku CSV for testing the grader (developer tool; not served).
// Puzzles are random but deterministic per seed: a random solved grid whose Dragons (1s) never
// touch, then givens removed one at a time while the puzzle still has exactly one solution
// under the full rules (Sudoku + Dragon rule). The output uses the delivery format the grader reads.
//
//   node tools/make-sudoku-sample.mjs [count=50] [out=sudoku-sample.csv] [--seed N]
import { writeFileSync } from 'node:fs';
import { rng } from '../src/shared/puzzle.js';
import { CELLS, countSolutions, gridString } from './sudoku/engine.mjs';

export const HEADER = 'id,tier,rating,givens,solution,needs_dragon_rule';

/** One puzzle: { givens, solution } as 81-number arrays. Stops removing at `target` givens. */
export function makePuzzle(random, target) {
  const solution = countSolutions(Array(CELLS).fill(0), { limit: 1, random }).first;
  const givens = solution.slice();
  const order = Array.from({ length: CELLS }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let left = CELLS;
  for (const c of order) {
    if (left <= target) break;
    const keep = givens[c];
    givens[c] = 0;
    if (countSolutions(givens, { limit: 2 }).count === 1) left--; else givens[c] = keep;
  }
  return { givens, solution };
}

export function makeSample(count, seed = 1) {
  const random = rng(seed);
  const lines = [HEADER];
  for (let i = 1; i <= count; i++) {
    const target = 20 + Math.floor(random() * 19); // aim for 20..38 givens; a puzzle that cannot lose more without gaining a second solution keeps more
    const { givens, solution } = makePuzzle(random, target);
    const id = 'SAMPLE' + String(i).padStart(5, '0');
    lines.push([id, '', '', gridString(givens), gridString(solution), ''].join(','));
  }
  return lines.join('\n') + '\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const seedAt = args.indexOf('--seed');
  const seed = seedAt >= 0 ? Number(args.splice(seedAt, 2)[1]) : 1;
  const count = Number(args[0] || 50), out = args[1] || 'sudoku-sample.csv';
  writeFileSync(out, makeSample(count, seed));
  console.log(`wrote ${count} puzzles to ${out}`);
}

#!/usr/bin/env node
// Checks every board in src/shared/h2hPool.js: valid placement, one solution, solvable by logic alone, no repeats (turned,
// flipped or renamed), and that the file matches its manifest (counts and SHA-256).
//   node tools/verify-pool.mjs            (every board)
//   node tools/verify-pool.mjs --sample 300
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { countSolutions } from '../src/shared/puzzle.js';
import { rateLogic } from '../test/legacy/js/levels.js';
import { POOL, POOL_VERSION, poolBoard, poolCount } from '../src/shared/h2hPool.js';
import { canonical } from './build-h2h-pool.mjs';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../src/shared/h2hPool.manifest.json', import.meta.url)), 'utf8'));
const problems = [];
const fail = (text) => problems.push(text);

if (manifest.version !== POOL_VERSION) fail(`manifest version ${manifest.version} is not ${POOL_VERSION}`);
for (const [sizeText, info] of Object.entries(manifest.sizes)) {
  const n = Number(sizeText);
  if (poolCount(n) !== info.count) fail(`${n}x${n}: ${poolCount(n)} boards, manifest says ${info.count}`);
  if (POOL[n].data.length !== info.count * info.recordLength) fail(`${n}x${n}: data length does not match count x record length`);
  if (createHash('sha256').update(POOL[n].data).digest('hex') !== info.sha256) fail(`${n}x${n}: SHA-256 differs from the manifest`);
  const sample = Number(arg('sample', 0));
  const indexes = sample > 0
    ? Array.from({ length: Math.min(sample, info.count) }, (_, i) => Math.floor((i * info.count) / Math.min(sample, info.count)))
    : Array.from({ length: info.count }, (_, i) => i);
  const seen = new Set();
  for (let i = 0; i < info.count; i += 1) {
    const key = canonical(poolBoard(n, i).regions, n);
    if (seen.has(key)) fail(`${n}x${n} board ${i}: repeats an earlier board`);
    seen.add(key);
  }
  for (const i of indexes) {
    const b = poolBoard(n, i);
    const { regions, solution } = b;
    if (regions.length !== n * n || solution.length !== n) { fail(`${n}x${n} board ${i}: wrong length`); continue; }
    if (new Set(regions).size !== n) fail(`${n}x${n} board ${i}: not ${n} color areas`);
    if (new Set(solution).size !== n) fail(`${n}x${n} board ${i}: a column is used twice`);
    if (new Set(solution.map((col, row) => regions[row * n + col])).size !== n) fail(`${n}x${n} board ${i}: two dragons share a color area`);
    for (let row = 1; row < n; row += 1) if (Math.abs(solution[row] - solution[row - 1]) < 2) fail(`${n}x${n} board ${i}: dragons touch`);
    const found = countSolutions(n, regions, 2);
    if (found.count !== 1 || found.first.join('') !== solution.join('')) fail(`${n}x${n} board ${i}: not exactly one solution, or not the stored one`);
    const rating = rateLogic(n, regions);
    if (!rating.solved) fail(`${n}x${n} board ${i}: needs a guess`);
    else if (rating.tier !== b.tier) fail(`${n}x${n} board ${i}: stored tier ${b.tier}, now ${rating.tier}`);
  }
  console.log(`${n}x${n}: checked ${indexes.length} of ${info.count} boards`);
}
if (problems.length) {
  console.error(problems.slice(0, 20).join('\n'));
  console.error(`${problems.length} problem(s)`);
  process.exit(1);
}
console.log('pool ok');

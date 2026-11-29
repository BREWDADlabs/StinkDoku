#!/usr/bin/env node
// Builds src/shared/h2hPool.js: ready-made 8x8 and 9x9 boards for head-to-head rooms, quick match and challenges.
// The Worker picks one at random. A 9x9 board takes about 7 ms to make (up to 30 ms), more than the 10 ms of CPU a
// Free-plan request gets, so boards are made here, once, and shipped inside the Worker.
//
//   node tools/build-h2h-pool.mjs                      (5,000 boards per size, sizes 8 and 9)
//   node tools/build-h2h-pool.mjs --count 20000        (extends: the first 5,000 are unchanged)
//   node tools/build-h2h-pool.mjs --size 9 --count 100 (one size)
//   --threads N  worker threads (the result does not depend on it)   --out DIR  write there instead of src/shared (tests)
//
// Every board kept has one solution and can be solved by logic alone (rateLogic.solved), so a race never needs a guess.
// DETERMINISTIC: candidate k of size n comes from the seed `h2h-pool-<n>-<k>`, candidates are judged in increasing k, so
// the kept boards and their order are the same however many threads run and in what order they finish. Extending a
// pool only appends. A board that repeats an earlier one (the same layout turned or flipped, or with the colour areas
// renamed) is skipped.
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { generate, hashString } from '../src/shared/puzzle.js';
import { rateLogic } from '../test/legacy/js/levels.js';

export const POOL_VERSION = 1;
const CHUNK = 200; // candidates per unit of work; the merge order is by chunk number, not by finish time

/** The layout with its colour areas renamed 0, 1, 2... in order of first appearance. */
function relabel(cells) {
  const names = new Map();
  let out = '';
  for (const area of cells) {
    if (!names.has(area)) names.set(area, names.size);
    out += names.get(area);
  }
  return out;
}

/** The same layout in each of its 8 turns and flips, areas renamed: the smallest text stands for all of them. */
export function canonical(regions, n) {
  const at = (r, c) => regions[r * n + c];
  const turns = [
    (r, c) => at(r, c),
    (r, c) => at(c, n - 1 - r),
    (r, c) => at(n - 1 - r, n - 1 - c),
    (r, c) => at(n - 1 - c, r),
    (r, c) => at(r, n - 1 - c),
    (r, c) => at(n - 1 - r, c),
    (r, c) => at(c, r),
    (r, c) => at(n - 1 - c, n - 1 - r),
  ];
  let best = null;
  for (const turn of turns) {
    const cells = [];
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) cells.push(turn(r, c));
    const text = relabel(cells);
    if (best === null || text < best) best = text;
  }
  return best;
}

function judgeChunk(n, chunk) {
  const kept = [];
  for (let k = chunk * CHUNK; k < (chunk + 1) * CHUNK; k += 1) {
    const puzzle = generate(n, hashString(`h2h-pool-${n}-${k}`));
    const rating = rateLogic(puzzle.n, puzzle.regions);
    if (!rating.solved) continue;
    kept.push({ k, regions: puzzle.regions.join(''), solution: puzzle.solution.join(''), tier: rating.tier, key: canonical(puzzle.regions, n) });
  }
  return kept;
}

if (!isMainThread) {
  parentPort.on('message', ({ n, chunk }) => parentPort.postMessage({ chunk, kept: judgeChunk(n, chunk) }));
  parentPort.postMessage({ ready: true });
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}

function arg(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
}

async function buildSize(n, count, threads) {
  const workers = await Promise.all(
    Array.from({ length: threads }, () => new Promise((resolve) => {
      const w = new Worker(new URL(import.meta.url));
      w.once('message', () => resolve(w));
    })),
  );
  const done = new Map();
  let nextChunk = 0;
  const hand = (w) => {
    const chunk = nextChunk;
    nextChunk += 1;
    w.postMessage({ n, chunk });
  };
  const result = await new Promise((resolve) => {
    const seen = new Set();
    const boards = [];
    let consumed = 0;
    let lastK = -1;
    let finished = false;
    const drain = () => {
      while (!finished && done.has(consumed)) {
        for (const board of done.get(consumed)) {
          lastK = board.k;
          if (seen.has(board.key)) continue;
          seen.add(board.key);
          boards.push(board);
          if (boards.length >= count) break;
        }
        done.delete(consumed);
        consumed += 1;
        if (boards.length >= count) { finished = true; resolve({ boards, lastK }); }
      }
    };
    for (const w of workers) {
      w.on('message', ({ chunk, kept }) => {
        done.set(chunk, kept);
        drain();
        if (!finished) hand(w);
      });
      hand(w);
    }
  });
  await Promise.all(workers.map((w) => w.terminate()));
  return result;
}

async function main() {
  const count = Number(arg('count', 5000));
  const sizes = String(arg('size', '8,9')).split(',').map(Number);
  const threads = Math.max(1, Number(arg('threads', Math.max(1, cpus().length - 1))));
  const pool = {};
  const manifest = { version: POOL_VERSION, sizes: {} };
  for (const n of sizes) {
    const started = Date.now();
    const { boards, lastK } = await buildSize(n, count, threads);
    const data = boards.map((b) => b.regions + b.solution + b.tier).join('');
    pool[n] = { count: boards.length, len: n * n + n + 1, data };
    const tiers = [0, 1, 2, 3, 4].map((t) => boards.filter((b) => b.tier === t).length);
    manifest.sizes[n] = { count: boards.length, lastK, recordLength: n * n + n + 1, tiers, sha256: createHash('sha256').update(data).digest('hex') };
    console.log(`${n}x${n}: ${boards.length} boards from ${lastK + 1} candidates in ${((Date.now() - started) / 1000).toFixed(1)} s; tiers 0-4: ${tiers.join(' / ')}`);
  }
  const lines = [
    '// Generated by tools/build-h2h-pool.mjs. Do not edit. Boards for head-to-head rooms (8x8 and 9x9).',
    '// One long string per size, fixed-width records, never parsed: board i is the substring at i * len. A record is the',
    "// colour area of each square (row by row, one digit), then the column of each row's dragon (one digit per row), then",
    '// the logic tier (0 single, 1 line, 2 reach, 3 set). Boards are only ever appended, so an index keeps its meaning.',
    `export const POOL_VERSION = ${POOL_VERSION};`,
    `export const POOL = ${JSON.stringify(pool)};`,
    '',
    'export const poolCount = (n) => (POOL[n] ? POOL[n].count : 0);',
    '',
    '/** The permanent id of a pool board; above 2^32 so it can never be mistaken for an older random seed. */',
    'export const poolId = (n, index) => 10_000_000_000 + POOL_VERSION * 1_000_000_000 + n * 10_000_000 + index;',
    '',
    '/** Board `index` of size n: { regionsText, regions, solution, tier }. */',
    'export function poolBoard(n, index) {',
    '  const size = POOL[n];',
    '  const record = size.data.slice(index * size.len, (index + 1) * size.len);',
    '  const cells = n * n;',
    '  const regionsText = record.slice(0, cells);',
    '  return { regionsText, regions: [...regionsText].map(Number), solution: [...record.slice(cells, cells + n)].map(Number), tier: Number(record[cells + n]) };',
    '}',
    '',
  ];
  const out = arg('out', fileURLToPath(new URL('../src/shared', import.meta.url)));
  writeFileSync(`${out}/h2hPool.js`, lines.join('\n'));
  writeFileSync(`${out}/h2hPool.manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
}

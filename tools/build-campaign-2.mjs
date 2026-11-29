#!/usr/bin/env node
// Builds app/src/core/campaignTable2.ts for levels 251-3250 with the CURRENT TypeScript solver, which
// has the chain technique (the old legacy engine in test/ has no chain, so this script bundles the
// TypeScript core with esbuild into a temp .mjs and imports that). For each level it grades candidate
// salts and picks the shipped board so difficulty climbs with the level number:
//   * every shipped board is solved by logic alone (solve().solved, tier at most 4),
//   * levels 251-400 stay chain-free (sets at most) and climb by logic score, from about level 250's
//     score (120) up to about the hardest boards the pools offer (the 85th percentile of chain-free
//     candidates around level 400 measured about 96, which would sink the mean below level 250, so
//     the baseline rises to 135 instead; the achieved mean is reported in docs/levels/RESULTS.md),
//   * from level 401 the climb is in chain steps: a baseline interpolated between the anchors below
//     plus a sawtooth inside each block of 10 (easier at a block's start, harder at its end).
// Salt counts: 64 per level up to 1400, then 192, so high chain counts are findable; at least 16
// solved candidates are kept (the search extends if fewer), and every level 251-400 keeps one
// chain-free board. Nothing is left to chance: no Math.random, no clock in any choice, so rerunning
// picks the same table.
//   node tools/build-campaign-2.mjs            (blocks in parallel, one child per core; writes the table)
//   node tools/build-campaign-2.mjs 251 300    (one chunk, prints JSON; used by the parent)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const FIRST = 251;
const LAST = 3250;
/** Salts tried per level; past 1400 high chain counts are rare, so the pool triples. */
const saltsFor = (level) => (level <= 1400 ? 64 : 192);
/** Each level keeps at least this many solved candidates (the search extends its salts to do so). */
const MIN_SOLVED = 16;
const SCORE_BASE_251 = 120;
const SCORE_BASE_400 = 135;
/** Chain-step baseline anchors: [level, chain steps], interpolated linearly. */
const ANCHORS = [[251, 0], [400, 0], [650, 1], [900, 2], [1150, 3], [1400, 5], [1650, 8], [3250, 12.5]];

let api = null;

/** The bundled TypeScript core (generate, hashString, levelSize, solve), built once and shared. */
async function core() {
  if (!api) api = await import(process.env.CAMPAIGN2_BUNDLE ?? bundle());
  return api;
}

/** Bundles the solver into a temp .mjs; plain Node tools cannot import TypeScript directly. */
function bundle() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = join(tmpdir(), 'stinkdoku-campaign2');
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, 'entry.mjs');
  const out = join(dir, 'core.mjs');
  writeFileSync(
    entry,
    `export { generate, hashString, levelSize } from ${JSON.stringify(join(root, 'app/src/core/puzzle.ts'))};\n` +
      `export { solve } from ${JSON.stringify(join(root, 'app/src/core/solver.ts'))};\n`,
  );
  esbuild.buildSync({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out });
  return out;
}

const baseline = (level) => {
  if (level <= ANCHORS[0][0]) return ANCHORS[0][1];
  let i = 0;
  while (i + 2 < ANCHORS.length && ANCHORS[i + 1][0] < level) i++;
  const [a, av] = ANCHORS[i];
  const [b, bv] = ANCHORS[i + 1];
  return av + ((level - a) / (b - a)) * (bv - av);
};

const saw = (pos) => -0.8 + (1.6 * pos) / 9;
const scoreBase = (level) => SCORE_BASE_251 + ((level - FIRST) / (400 - FIRST)) * (SCORE_BASE_400 - SCORE_BASE_251);

async function candidates(level) {
  const { generate, hashString, levelSize, solve } = await core();
  const seedFor = (k) => hashString(k === 0 ? 'level-' + level : 'level-' + level + '#' + k);
  const K = saltsFor(level);
  const cap = 4 * K;
  const out = [];
  for (let k = 0; k < cap; k++) {
    const more = k < K || out.length < MIN_SOLVED || (level <= 400 && !out.some((c) => c.chain === 0));
    if (!more) break;
    const p = generate(levelSize(level), seedFor(k));
    const r = solve(p.n, p.regions);
    if (r.solved) out.push({ k, chain: r.uses.chain, score: r.score });
  }
  if (out.length === 0) throw new Error('level ' + level + ' has no solved candidate in ' + cap + ' salts');
  if (level <= 400 && !out.some((c) => c.chain === 0)) throw new Error('level ' + level + ' has no chain-free candidate in ' + cap + ' salts');
  return out;
}

const percentile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];

/** Picks the board shipped for each level of one block of 10 (levels start..start+9, pools in order). */
function buildBlock(start, pools) {
  const easyEra = start + 9 <= 400;
  const per = pools.map((pool) => (easyEra ? pool.filter((c) => c.chain === 0) : pool));
  for (const pool of per) if (pool.length === 0) throw new Error('level range ' + start + ' has an empty candidate pool');
  const flat = per.flat().map((c) => c.score).sort((a, b) => a - b);
  const lo = percentile(flat, 0.3);
  const hi = percentile(flat, 0.9);
  return per.map((cands, pos) => {
    const level = start + pos;
    let best = null;
    if (level <= 400) {
      // Sets-only era: every candidate has chain 0, so the sawtooth runs in score points around the
      // score baseline; the candidate nearest that target ships, the lowest salt breaking ties.
      const target = scoreBase(level) + saw(pos) * (15 / 0.8);
      let d = Infinity;
      for (const c of cands) {
        const dist = Math.abs(c.score - target);
        if (dist < d || (dist === d && c.k < best.k)) {
          best = c;
          d = dist;
        }
      }
      return { level, k: best.k, chain: best.chain, score: best.score };
    }
    // Chain era: the chain count closest to the block's target wins. When that whole step is not in the
    // pool (a few chain counts are rare among generated boards, chain 2 especially), the board at or
    // above the step ships, so no level falls below its rounded baseline and a band's mean keeps above
    // the ladder's midpoint (the acceptance tests floor them there); if nothing that hard exists, the
    // closest board does, as at the top where the pools cap out. Remaining ties: an exact half-step tie
    // goes to the harder board, then the score nearest the block's percentile target, then the lowest salt.
    const target = baseline(level) + saw(pos);
    const scoreTarget = lo + (pos / 9) * (hi - lo);
    const wanted = Math.max(0, Math.round(target));
    const inHand = cands.some((c) => c.chain === wanted);
    let dChain = Infinity;
    let dScore = Infinity;
    for (const c of cands) {
      const dc = Math.abs(c.chain - target);
      const ds = Math.abs(c.score - scoreTarget);
      const above = !inHand && c.chain >= wanted ? 0 : 1;
      if (
        best === null ||
        above < best.above ||
        (above === best.above && dc < dChain) ||
        (above === best.above && dc === dChain && c.chain > best.chain) ||
        (above === best.above && dc === dChain && c.chain === best.chain && ds < dScore) ||
        (above === best.above && dc === dChain && c.chain === best.chain && ds === dScore && c.k < best.k)
      ) {
        best = c;
        best.above = above;
        dChain = dc;
        dScore = ds;
      }
    }
    return { level, k: best.k, chain: best.chain, score: best.score };
  });
}

async function runChunk(from, to) {
  const rows = [];
  const began = Date.now();
  for (let start = from; start <= to; start += 10) {
    const pools = [];
    for (let level = start; level < start + 10; level++) pools.push(await candidates(level));
    rows.push(...buildBlock(start, pools));
    if (((start - from) / 10) % 20 === 19) console.error('chunk ' + from + '-' + to + ': through level ' + (start + 9) + ' at ' + Math.round((Date.now() - began) / 1000) + 's');
  }
  process.stdout.write(JSON.stringify(rows));
}

function writeTable(rows) {
  const fmt = (list) => {
    const lines = [];
    for (let i = 0; i < list.length; i += 25) lines.push('  ' + list.slice(i, i + 25).join(', ') + ',');
    return '[\n' + lines.join('\n') + '\n]';
  };
  const ts = `// Levels ${FIRST}-${LAST}, built by tools/build-campaign-2.mjs: the attempt (salt) of the board shipped
// for each level, its chain-step count (one base 36 character per level) and the logic score of that
// board. The chain solver grades the boards, so every one is solvable by logic alone (never a guess);
// the sets-only era up to level 400 climbs by score, after that the chain steps climb with the level
// number, rising inside each block of 10. Generated; do not edit by hand.
export const CAMPAIGN2_FIRST = ${FIRST};
export const CAMPAIGN2_LAST = ${LAST};
export const CAMPAIGN2_ATTEMPTS: readonly number[] = ${fmt(rows.map((r) => r.k))};
export const CAMPAIGN2_CHAIN: string = '${rows.map((r) => r.chain.toString(36)).join('')}';
export const CAMPAIGN2_SCORES: readonly number[] = ${fmt(rows.map((r) => r.score))};
`;
  writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'src', 'core', 'campaignTable2.ts'), ts);
}

function report(rows, seconds) {
  console.log('build-campaign-2: wrote ' + rows.length + ' levels (' + FIRST + '-' + LAST + ') in ' + Math.round(seconds) + 's');
  for (let a = FIRST; a <= LAST; a += 250) {
    const band = rows.filter((r) => r.level >= a && r.level < a + 250);
    const meanChain = band.reduce((t, r) => t + r.chain, 0) / band.length;
    const meanScore = band.reduce((t, r) => t + r.score, 0) / band.length;
    console.log('  levels ' + a + '-' + (a + band.length - 1) + ': mean chain ' + meanChain.toFixed(2) + ', mean score ' + meanScore.toFixed(1));
  }
  const sets = rows.filter((r) => r.level <= 400);
  const setsChain = sets.reduce((t, r) => t + r.chain, 0) / sets.length;
  const setsScore = sets.reduce((t, r) => t + r.score, 0) / sets.length;
  console.log('  sets era ' + FIRST + '-400: mean chain ' + setsChain.toFixed(2) + ', mean score ' + setsScore.toFixed(1));
  console.log('  check: chain failures in 251-400: ' + rows.filter((r) => r.level <= 400 && r.chain !== 0).length);
}

async function main() {
  const workers = Math.max(1, cpus().length);
  const starts = [];
  for (let start = FIRST; start <= LAST; start += 10) starts.push(start);
  const per = Math.ceil(starts.length / workers);
  const bundlePath = bundle();
  const began = Date.now();
  const jobs = [];
  for (let i = 0; i < starts.length; i += per) {
    const from = starts[i];
    const to = starts[Math.min(starts.length - 1, i + per - 1)] + 9;
    jobs.push(
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), String(from), String(to)], {
          env: { ...process.env, CAMPAIGN2_BUNDLE: bundlePath },
        });
        let out = '';
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => process.stderr.write(d));
        child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error('chunk ' + from + '-' + to + ' failed with code ' + code))));
      }),
    );
  }
  const rows = (await Promise.all(jobs)).flat().sort((a, b) => a.level - b.level);
  if (rows.length !== LAST - FIRST + 1 || rows[0].level !== FIRST || rows[rows.length - 1].level !== LAST) {
    throw new Error('expected one row per level ' + FIRST + '-' + LAST + ', got ' + rows.length + ' rows');
  }
  writeTable(rows);
  report(rows, (Date.now() - began) / 1000);
}

const args = process.argv.slice(2);
if (args.length === 2) {
  const [from, to] = args.map(Number);
  await runChunk(from, to);
} else {
  await main();
}

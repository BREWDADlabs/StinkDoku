#!/usr/bin/env node
// Runs the reference JavaScript engine and writes test/fixtures/parity.json: SHA-256 digests of
// generate() output (400 seeds per size 5-9), levelPuzzle(1..300) and rateLogic for levels 4..250. The client's
// engine is tested against this file, so the two can never drift apart.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generate, hashString } from '../src/shared/puzzle.js';
import { levelPuzzle, rateLogic } from '../test/legacy/js/levels.js';

const SEEDS_PER_SIZE = 400;
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const generateRows = [];
for (let n = 5; n <= 9; n++) {
  for (let i = 0; i < SEEDS_PER_SIZE; i++) {
    const seed = hashString(`parity-${n}-${i}`);
    generateRows.push({ n, seed, sha256: digest(generate(n, seed)) });
  }
}

const levelRows = [];
for (let level = 1; level <= 300; level++) {
  levelRows.push({ level, sha256: digest(levelPuzzle(level)) });
}
const rateRows = [];
for (let level = 4; level <= 250; level++) {
  const p = levelPuzzle(level);
  rateRows.push({ level, sha256: digest(rateLogic(p.n, p.regions)) });
}

const out = { version: 2, generate: generateRows, levelPuzzle: levelRows, rateLogic: rateRows };
const path = resolve('test/fixtures/parity.json');
writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
console.log(`make-parity-fixture: wrote ${generateRows.length} generate, ${levelRows.length} levelPuzzle, ${rateRows.length} rateLogic digests`);

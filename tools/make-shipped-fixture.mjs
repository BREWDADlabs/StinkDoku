#!/usr/bin/env node
// Writes test/fixtures/shipped-boards.json: the exact board of every campaign level (1 to 3250) and of every daily
// date in the frozen spans (practice and race), as the game generates them today.
//
// The file is a record of what players already have. Saves, progress and daily races depend on every level number
// and every date giving the same board forever, so app/src/core/shipped*.test.ts regenerates all of them and compares
// with this file. Run this tool ONLY to add boards that did not exist before (more levels, later dates). If a test
// fails after a change to the generator, the change is wrong: fix the generator, never this file.
//
//   node tools/make-shipped-fixture.mjs           check that the file on disk matches (exit 1 when it does not)
//   node tools/make-shipped-fixture.mjs --write   write the file
import { buildSync } from 'esbuild';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'shipped-'));
const entry = join(dir, 'entry.ts');
const core = (name) => JSON.stringify(join(root, 'app/src/core', name));
writeFileSync(entry, `export { levelPuzzle } from ${core('levels')};\nexport { dailyPuzzle, raceDaily } from ${core('daily')};\nexport * from ${core('shipped')};\n`);
buildSync({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'core.mjs'), logLevel: 'error' });
const { levelPuzzle, dailyPuzzle, raceDaily, boardText, datesBetween, SHIPPED_LEVELS, DAILY_V1_SPAN, DAILY_V2_SPAN, RACE_GRADED_SPAN } = await import(pathToFileURL(join(dir, 'core.mjs')).href);
rmSync(dir, { recursive: true, force: true });

const levels = [];
for (let level = 1; level <= SHIPPED_LEVELS; level++) levels.push(boardText(levelPuzzle(level)));
const dailyV1 = datesBetween(...DAILY_V1_SPAN).map((date) => boardText(dailyPuzzle(date, null)));
const dailyV2 = datesBetween(...DAILY_V2_SPAN).map((date) => boardText(dailyPuzzle(date, DAILY_V2_SPAN[0])));
const raceGraded = datesBetween(...RACE_GRADED_SPAN).map((date) => boardText(raceDaily(date, RACE_GRADED_SPAN[0]).puzzle));
const lines = (list) => '[\n' + list.map((s) => JSON.stringify(s)).join(',\n') + '\n]';
const text = `{\n"format": "one board per entry: the area of each square in reading order, a bar, then the dragon's column in each row",\n"levels": ${lines(levels)},\n"dailyV1": ${lines(dailyV1)},\n"dailyV2": ${lines(dailyV2)},\n"raceGraded": ${lines(raceGraded)}\n}\n`;

const file = join(root, 'test/fixtures/shipped-boards.json');
if (process.argv.includes('--write')) {
  writeFileSync(file, text);
  console.log(`wrote ${file}: ${levels.length} levels, ${dailyV1.length} + ${dailyV2.length} daily boards, ${raceGraded.length} race boards`);
} else if (!existsSync(file) || readFileSync(file, 'utf8') !== text) {
  console.error('test/fixtures/shipped-boards.json does not match what the game generates now');
  process.exit(1);
} else {
  console.log(`matches: ${levels.length} levels, ${dailyV1.length} + ${dailyV2.length} daily boards, ${raceGraded.length} race boards`);
}

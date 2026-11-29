#!/usr/bin/env node
// Writes src/worker/raceBoards.js: the graded race board of every date from 2026-12-01 to 2036-12-31, exactly as
// raceDaily (app/src/core/daily.ts) makes it.
//
// Making a race board means trying several boards and solving each: about 150 ms of work for a Sunday 9x9. A server
// request is allowed about 10 ms, so the server must never make one while a player waits. It looks the board up in
// this table instead (src/worker/daily.js), and only a date past the end of the table falls back to making it.
//
// The table is a record, like test/fixtures/shipped-boards.json: a date keeps its board forever. Run --write only to
// add later dates. If the check fails after a change to the generator or the solver, the change is wrong, not the table.
//
//   node tools/make-race-table.mjs           check every date against raceDaily (a few minutes; exit 1 on a difference)
//   node tools/make-race-table.mjs --write   write the file
import { buildSync } from 'esbuild';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FIRST = '2026-12-01';
const LAST = '2036-12-31';

const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'race-table-'));
const entry = join(dir, 'entry.ts');
const core = (name) => JSON.stringify(join(root, 'app/src/core', name));
writeFileSync(entry, `export { raceDaily } from ${core('daily')};\nexport { boardText, datesBetween } from ${core('shipped')};\n`);
buildSync({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'core.mjs'), logLevel: 'error' });
const { raceDaily, boardText, datesBetween } = await import(pathToFileURL(join(dir, 'core.mjs')).href);
rmSync(dir, { recursive: true, force: true });

const boards = datesBetween(FIRST, LAST).map((date) => {
  const { puzzle, engine } = raceDaily(date, FIRST);
  if (engine !== 2) throw new Error(date + ' is not a graded race board');
  return boardText(puzzle);
});
const text = `// The graded race board of every date from ${FIRST} to ${LAST}, one per line in date order: the area of each
// square in reading order, a bar, then the dragon's column in each row. Written by tools/make-race-table.mjs, which
// explains why the server looks boards up here and never makes one during a request. Do not edit by hand.
export const RACE_TABLE_FIRST = '${FIRST}';
export const RACE_TABLE = [
${boards.map((b) => `'${b}',`).join('\n')}
];
`;

const file = join(root, 'src/worker/raceBoards.js');
if (process.argv.includes('--write')) {
  writeFileSync(file, text);
  console.log(`wrote ${file}: ${boards.length} race boards`);
} else if (!existsSync(file) || readFileSync(file, 'utf8') !== text) {
  console.error('src/worker/raceBoards.js does not match what raceDaily makes now');
  process.exit(1);
} else {
  console.log(`matches: ${boards.length} race boards`);
}

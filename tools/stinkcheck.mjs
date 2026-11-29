#!/usr/bin/env node
// stinkcheck — check a Sudoku CSV and turn its good puzzles into StinkDoku Dragon Sudoku puzzles.
// Developer tool: not part of the app and never served. Installed as the `stinkcheck` command (docs/SUDOKU_GRADER.md).
//
//   stinkcheck <file.csv> [--out <file.csv>] [--require-dragon] [--limit <n>] [--help]
//
// Columns (header row required; names are matched without case):
//   givens:   givens | puzzle | quizzes | quiz | board
//   solution: solution | solutions | answer
//   id:       id | puzzle_id | name (a row number is used if there is none)
// Empty cells are 0 or '.'.
//
// For every line, using exhaustive search (no estimates):
//  1. The solution must be a valid Sudoku, and the givens must match it.
//  2. The puzzle must have exactly one answer, either under plain Sudoku rules (then it does not
//     need the Dragon rule), or under the Dragon rule (then the rule is what makes it unique).
//  3. The Dragon is a digit whose 9 cells never touch in the solution. It is renamed to 1 in the
//     givens and the solution. That is the same puzzle with different labels, nothing else changes.
//  4. The renamed puzzle is re-checked and graded by logic (tier, score).
//
// Output: <name>.stinkcheck.csv (good puzzles, play order) and <name>.stinkcheck.report.txt.
// Exit codes: 0 = no failed lines; 1 = some lines failed (they are left out); 2 = usage or file error.
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseGrid, isValidSudoku, dragonsApart, givensMatch, countSolutions, grade, TECHNIQUES, KING, MAX_TIER,
} from './sudoku/engine.mjs';

export const USAGE = `Usage: stinkcheck <file.csv> [--out <file.csv>] [--require-dragon] [--limit <n>]

  --out <file>       where to write the good puzzles (default: <name>.stinkcheck.csv next to the input)
  --require-dragon   keep only puzzles that need the Dragon rule (not unique under plain Sudoku)
  --limit <n>        check only the first n lines (for a quick test)
  --help             show this message`;

export const OUT_HEADER = 'level,id,tier,score,hardest,needs_dragon_rule,dragon_digit,dragon_steps,givens_count,steps,givens,solution';

const COLS = {
  id: ['id', 'puzzle_id', 'name'],
  givens: ['givens', 'puzzle', 'quizzes', 'quiz', 'board'],
  solution: ['solution', 'solutions', 'answer'],
};

const splitLine = (line) => line.split(',').map((s) => s.trim().replace(/^"(.*)"$/, '$1'));

/** Map the header names to column positions. Throws with a helpful message when the file has no usable header. */
export function findColumns(header) {
  const names = header.map((h) => h.toLowerCase());
  const pick = (options) => {
    const hit = options.find((n) => names.includes(n));
    return hit === undefined ? -1 : names.indexOf(hit);
  };
  const cols = { id: pick(COLS.id), givens: pick(COLS.givens), solution: pick(COLS.solution) };
  if (cols.givens < 0 || cols.solution < 0) {
    throw new Error(`need a givens column (${COLS.givens.join(', ')}) and a solution column (${COLS.solution.join(', ')}); the header has: ${header.join(', ')}`);
  }
  return cols;
}

/** CSV text -> { cols, rows: [{ line, id, givens, solution }] }. */
export function parseFile(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) throw new Error('the file is empty');
  const cols = findColumns(splitLine(lines[0]));
  const rows = lines.slice(1).map((text, i) => {
    const f = splitLine(text), line = i + 2;
    const id = cols.id >= 0 && f[cols.id] ? f[cols.id] : `row${line}`;
    return { line, id, givens: f[cols.givens] ?? '', solution: f[cols.solution] ?? '' };
  });
  return { cols, rows };
}

/** Swap digit d and digit 1 (works on arrays of numbers). Applying it twice gives the original. */
export function renameDigit(cells, d) {
  return cells.map((v) => (v === d ? 1 : v === 1 ? d : v));
}

/** True when no two cells holding digit d touch in the solution. */
export function digitCanBeDragon(solution, d) {
  for (let c = 0; c < 81; c++) {
    if (solution[c] === d && KING[c].some((k) => solution[k] === d)) return false;
  }
  return true;
}

const fail = (row, reason) => ({ status: 'failed', id: row.id, line: row.line, reason });

/** Check and convert one line. Returns { status: 'ok' | 'failed' | 'dropped', … }. */
export function checkRow(row) {
  const givens = parseGrid(row.givens.trim().replace(/\./g, '0'));
  const solution = parseGrid(row.solution.trim(), { allowEmpty: false });
  if (!givens) return fail(row, `givens must be 81 characters (got ${row.givens.trim().length})`);
  if (!solution) return fail(row, `solution must be 81 characters of 1-9 (got ${row.solution.trim().length})`);
  if (!isValidSudoku(solution)) return fail(row, 'solution is not a valid Sudoku');
  if (!givensMatch(givens, solution)) return fail(row, 'a given does not match the solution');

  const plain = countSolutions(givens, { dragon: false, limit: 2 }).count;
  const choices = [];
  for (let d = 1; d <= 9; d++) if (digitCanBeDragon(solution, d)) choices.push(d);
  if (!choices.length) return fail(row, 'no digit can be the Dragon: every digit touches another copy of itself');

  // Plain uniqueness does not depend on which digit is the Dragon, so the choice only matters
  // when the puzzle needs the rule: try the Dragon digits in order and take the first that works.
  let pick = null;
  if (plain === 1) {
    pick = { d: choices[0], needs: false };
  } else {
    for (const d of choices) {
      if (countSolutions(renameDigit(givens, d), { limit: 2 }).count === 1) { pick = { d, needs: true }; break; }
    }
  }
  if (!pick) return fail(row, `more than one answer, and no Dragon digit makes it unique (plain Sudoku: ${plain} answers)`);

  const g2 = renameDigit(givens, pick.d), s2 = renameDigit(solution, pick.d);
  // Re-check the renamed puzzle directly, not only through the argument above.
  if (!dragonsApart(s2) || countSolutions(g2, { limit: 2 }).count !== 1) return fail(row, 'internal check failed after renaming (please report)');
  const result = grade(g2, s2);
  if (!result.sound) return fail(row, `grader error (please report): ${result.error}`);
  if (!result.solved) return { status: 'dropped', id: row.id, line: row.line, reason: 'unique, but not solved by the implemented techniques' };
  return {
    status: 'ok', id: row.id, line: row.line, result, needsRule: pick.needs, dragon: pick.d,
    givens: g2.join(''), solution: s2.join(''), givensCount: givens.filter(Boolean).length,
  };
}

export function playOrder(ok) {
  return ok.slice().sort((a, b) =>
    a.result.tier - b.result.tier || a.result.score - b.result.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const stepsText = (steps) => TECHNIQUES.filter((t) => steps[t.name]).map((t) => `${t.name}:${steps[t.name]}`).join(' ');

export function renderCsv(ordered) {
  const lines = [OUT_HEADER];
  ordered.forEach((r, i) => lines.push([
    i + 1, r.id, r.result.tier, r.result.score, r.result.hardest, r.needsRule ? 1 : 0, r.dragon,
    r.result.dragonSteps, r.givensCount, stepsText(r.result.steps), r.givens, r.solution,
  ].join(',')));
  return lines.join('\n') + '\n';
}

export function renderReport(s) {
  const out = ['stinkcheck report', '', `Input:  ${s.input}`, `Output: ${s.output}`, ''];
  out.push(`Lines checked:                 ${s.total}`);
  out.push(`Good (in output):              ${s.ok.length}`);
  out.push(`  unique under plain Sudoku:   ${s.ok.filter((r) => !r.needsRule).length} (the Dragon rule is not needed)`);
  out.push(`  needs the Dragon rule:       ${s.ok.filter((r) => r.needsRule).length}`);
  if (s.requireDragon) out.push(`  left out by --require-dragon: ${s.leftOut}`);
  out.push(`Failed (wrong or no single answer): ${s.failed.length}`);
  out.push(`Dropped (unique, not logic-solvable): ${s.dropped.length}`, '');
  out.push('Dragon digit chosen (original digit renamed to 1):');
  out.push('  ' + Array.from({ length: 9 }, (_, i) => `${i + 1}: ${s.ok.filter((r) => r.dragon === i + 1).length}`).join('   '), '');
  out.push('Tier spread (tier = hardest technique needed):');
  for (let t = 1; t <= MAX_TIER; t++) out.push(`  tier ${t}: ${s.ok.filter((r) => r.result.tier === t).length}`);
  const group = (title, rows) => {
    if (!rows.length) return;
    const counts = new Map();
    for (const r of rows) counts.set(r.reason, (counts.get(r.reason) || 0) + 1);
    out.push('', `${title} by reason:`);
    for (const [reason, n] of [...counts].sort((a, b) => b[1] - a[1])) out.push(`  ${String(n).padStart(8)}  ${reason}`);
    out.push(`  first examples:`);
    for (const r of rows.slice(0, 15)) out.push(`    line ${r.line}  ${r.id}`);
  };
  group('FAILED', s.failed);
  group('DROPPED', s.dropped);
  return out.join('\n') + '\n';
}

export function parseArgs(argv) {
  const opts = { file: null, out: null, requireDragon: false, limit: 0, help: false, error: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--require-dragon') opts.requireDragon = true;
    else if (a === '--out') { opts.out = argv[++i] ?? null; if (!opts.out) opts.error = '--out needs a file name'; }
    else if (a === '--limit') { opts.limit = Number(argv[++i]); if (!(opts.limit > 0)) opts.error = '--limit needs a number above 0'; }
    else if (a.startsWith('--')) opts.error = `unknown option ${a}`;
    else if (!opts.file) opts.file = a;
    else opts.error = `unexpected argument ${a}`;
  }
  if (!opts.help && !opts.error && !opts.file) opts.error = 'give the path to a CSV file';
  return opts;
}

export function main(argv, { log = console.log, err = console.error } = {}) {
  const opts = parseArgs(argv);
  if (opts.help) { log(USAGE); return 0; }
  if (opts.error) { err(`stinkcheck: ${opts.error}\n\n${USAGE}`); return 2; }
  const input = resolve(opts.file);
  let parsed;
  try { parsed = parseFile(readFileSync(input, 'utf8')); } catch (e) { err(`stinkcheck: cannot read ${input}: ${e.message}`); return 2; }
  const started = Date.now();
  const rows = opts.limit ? parsed.rows.slice(0, opts.limit) : parsed.rows;
  const seen = new Set();
  const results = rows.map((row) => {
    if (seen.has(row.id)) return fail(row, 'duplicate id');
    seen.add(row.id);
    return checkRow(row);
  });
  const ok = results.filter((r) => r.status === 'ok');
  const kept = opts.requireDragon ? ok.filter((r) => r.needsRule) : ok;
  const dir = dirname(input), name = basename(input, extname(input));
  const output = opts.out ? resolve(opts.out) : join(dir, `${name}.stinkcheck.csv`);
  const report = join(dirname(output), `${basename(output, extname(output))}.report.txt`);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, renderCsv(playOrder(kept)));
  const failed = results.filter((r) => r.status === 'failed'), dropped = results.filter((r) => r.status === 'dropped');
  writeFileSync(report, renderReport({
    input, output, total: results.length, ok: kept, failed, dropped,
    requireDragon: opts.requireDragon, leftOut: ok.length - kept.length,
  }));
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  log(`${results.length} lines in ${secs}s: ${kept.length} good, ${failed.length} failed, ${dropped.length} dropped.`);
  log(`Need the Dragon rule: ${kept.filter((r) => r.needsRule).length} of ${kept.length}. Unique under plain Sudoku: ${kept.filter((r) => !r.needsRule).length}.`);
  log(`Output: ${output}`);
  log(`Report: ${report}`);
  return failed.length ? 1 : 0;
}

const self = fileURLToPath(import.meta.url);
let invoked = '';
try { invoked = process.argv[1] ? realpathSync(process.argv[1]) : ''; } catch { /* imported, not run */ }
if (invoked === self) process.exitCode = main(process.argv.slice(2));

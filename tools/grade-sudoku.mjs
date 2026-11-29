#!/usr/bin/env node
// stinkdoku-grade — validate and grade a Dragon Sudoku puzzle CSV (developer tool; not served).
//
//   stinkdoku-grade <puzzles.csv> [--out <graded.csv>] [--keep-going] [--require-dragon]
//
// Input (one puzzle per line, header row required; see docs/SUDOKU_GRADER.md):
//   id,tier,rating,givens,solution,needs_dragon_rule      (tier, rating, needs_dragon_rule optional)
// An optional `type` column is allowed; lines whose type is not `sudoku` are skipped and listed.
//
// For every line it checks: 81-character givens and solution, a valid Sudoku solution, givens that
// match it, Dragons (1s) that never touch, and exactly ONE solution under the full rules. It also
// works out whether the Dragon rule is needed (more than one answer without it), then solves the
// puzzle by logic only and rates it by the hardest technique it needed.
//
// Output, written next to the input unless --out is given:
//   <name>.graded.csv   every gradeable puzzle in play order (tier, then score): level,id,tier,score,…
//   <name>.report.txt   totals, failures with reasons, dropped puzzles, tier spread
// Exit codes: 0 = done, no failures; 1 = some lines failed (no graded file unless --keep-going);
// 2 = usage error or unreadable file.
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseGrid, isValidSudoku, dragonsApart, givensMatch, countSolutions, grade, TECHNIQUES, MAX_TIER,
} from './sudoku/engine.mjs';

export const USAGE = `Usage: stinkdoku-grade <puzzles.csv> [--out <graded.csv>] [--keep-going] [--require-dragon]

  --out <file>       where to write the graded CSV (default: <name>.graded.csv next to the input)
  --keep-going       write the graded file even if some lines failed (failed lines are left out)
  --require-dragon   leave out puzzles that can be solved without the Dragon rule
  --help             show this message`;

export const OUT_HEADER = 'level,id,tier,score,hardest,needs_dragon_rule,dragon_steps,givens_count,source_tier,source_rating,steps,givens,solution';

export function parseArgs(argv) {
  const opts = { file: null, out: null, keepGoing: false, requireDragon: false, help: false, error: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--keep-going') opts.keepGoing = true;
    else if (a === '--require-dragon') opts.requireDragon = true;
    else if (a === '--out') { opts.out = argv[++i] ?? null; if (!opts.out) opts.error = '--out needs a file name'; }
    else if (a.startsWith('--')) opts.error = `unknown option ${a}`;
    else if (!opts.file) opts.file = a;
    else opts.error = `unexpected argument ${a}`;
  }
  if (!opts.help && !opts.error && !opts.file) opts.error = 'give the path to a puzzle CSV';
  return opts;
}

/** CSV text -> { columns, rows: [{line, fields:{…}}] }. Plain comma-separated, no quoting needed. */
export function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const headerAt = lines.findIndex((l) => l.trim());
  if (headerAt < 0) throw new Error('the file is empty');
  const columns = lines[headerAt].split(',').map((h) => h.trim().toLowerCase());
  for (const need of ['id', 'givens', 'solution']) {
    if (!columns.includes(need)) throw new Error(`the header row has no "${need}" column (found: ${columns.join(', ')})`);
  }
  const rows = [];
  for (let i = headerAt + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const parts = lines[i].split(',').map((p) => p.trim());
    const fields = {};
    columns.forEach((c, k) => { fields[c] = parts[k] ?? ''; });
    rows.push({ line: i + 1, fields, extra: parts.length > columns.length });
  }
  return { columns, rows };
}

/**
 * Check and grade one line. Returns { status: 'ok'|'failed'|'skipped'|'dropped', … }.
 * 'failed' = the data is wrong; 'dropped' = valid but not solvable by the implemented techniques
 * (or, with requireDragon, solvable without the Dragon rule); 'skipped' = not a sudoku line.
 */
export function checkRow(row, { requireDragon = false } = {}) {
  const f = row.fields, id = f.id, errors = [], warnings = [];
  if (f.type && f.type.toLowerCase() !== 'sudoku') return { status: 'skipped', id, reason: `type "${f.type}" is not handled by this tool` };
  if (!id) errors.push('missing id');
  if (row.extra) errors.push('more fields than header columns');
  const givens = parseGrid(f.givens);
  const solution = parseGrid(f.solution, { allowEmpty: false });
  if (!givens) errors.push(`givens must be exactly 81 characters of 0-9 (got ${f.givens.length})`);
  if (!solution) errors.push(`solution must be exactly 81 characters of 1-9 (got ${f.solution.length})`);
  if (errors.length) return { status: 'failed', id, errors };
  if (!isValidSudoku(solution)) errors.push('solution is not a valid Sudoku (a row, column or box repeats a digit)');
  if (!dragonsApart(solution)) errors.push('two Dragons (1s) touch in the solution');
  if (!givensMatch(givens, solution)) errors.push('a given does not match the solution');
  if (errors.length) return { status: 'failed', id, errors };
  const full = countSolutions(givens, { limit: 2 });
  if (full.count !== 1) return { status: 'failed', id, errors: ['puzzle has more than one solution under the full rules'] };
  const needsDragon = countSolutions(givens, { dragon: false, limit: 2 }).count > 1;
  const stated = f.needs_dragon_rule;
  if (stated === '0' || stated === '1') {
    if ((stated === '1') !== needsDragon) warnings.push(`needs_dragon_rule says ${stated}, measured ${needsDragon ? 1 : 0} (measured value used)`);
  } else if (stated) warnings.push(`needs_dragon_rule "${stated}" is not 0 or 1 (ignored)`);
  const result = grade(givens, solution);
  if (!result.sound) return { status: 'failed', id, errors: [`grader error (please report): ${result.error}`] };
  const base = {
    id, needsDragon, warnings, result,
    givens: f.givens.replace(/\./g, '0'), solution: f.solution,
    givensCount: givens.filter(Boolean).length,
    sourceTier: f.tier ?? '', sourceRating: f.rating ?? '',
  };
  if (!result.solved) return { ...base, status: 'dropped', reason: 'not solved by the implemented techniques' };
  if (requireDragon && !needsDragon) return { ...base, status: 'dropped', reason: 'solvable without the Dragon rule (--require-dragon)' };
  return { ...base, status: 'ok' };
}

/** Play order: tier, then score, then the source rating, then id. Difficulty never drops. */
export function playOrder(ok) {
  const rating = (r) => (r.sourceRating === '' || Number.isNaN(Number(r.sourceRating)) ? Infinity : Number(r.sourceRating));
  return ok.slice().sort((a, b) =>
    a.result.tier - b.result.tier || a.result.score - b.result.score || rating(a) - rating(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export const stepsText = (steps) => TECHNIQUES.filter((t) => steps[t.name]).map((t) => `${t.name}:${steps[t.name]}`).join(' ');

export function renderGraded(ordered) {
  const lines = [OUT_HEADER];
  ordered.forEach((r, i) => {
    lines.push([i + 1, r.id, r.result.tier, r.result.score, r.result.hardest, r.needsDragon ? 1 : 0, r.result.dragonSteps,
      r.givensCount, r.sourceTier, r.sourceRating, stepsText(r.result.steps), r.givens, r.solution].join(','));
  });
  return lines.join('\n') + '\n';
}

/** Grade every row. Duplicate ids fail (every copy after the first). */
export function gradeAll(rows, opts = {}, onProgress = null) {
  const seen = new Set(), results = [];
  rows.forEach((row, i) => {
    let r = checkRow(row, opts);
    if (r.id && seen.has(r.id) && r.status !== 'skipped') r = { status: 'failed', id: r.id, errors: ['duplicate id'] };
    if (r.id) seen.add(r.id);
    results.push({ ...r, line: row.line });
    if (onProgress) onProgress(i + 1, rows.length);
  });
  return results;
}

export function summarise(results) {
  const by = (s) => results.filter((r) => r.status === s);
  const ok = by('ok');
  const tiers = Array.from({ length: MAX_TIER }, (_, i) => ok.filter((r) => r.result.tier === i + 1).length);
  return {
    total: results.length, ok: ok.length, failed: by('failed'), dropped: by('dropped'), skipped: by('skipped'),
    warned: results.filter((r) => r.warnings && r.warnings.length), tiers,
    needsDragon: ok.filter((r) => r.needsDragon).length,
  };
}

export function renderReport(sum, { input, graded, wroteGraded }) {
  const out = [];
  out.push('StinkDoku Dragon Sudoku grading report', '');
  out.push(`Input:  ${input}`);
  out.push(`Output: ${wroteGraded ? graded : '(not written: fix the failed lines, or re-run with --keep-going)'}`, '');
  out.push(`Lines read:              ${sum.total}`);
  out.push(`Graded (in output):      ${sum.ok}`);
  out.push(`Failed (bad data):       ${sum.failed.length}`);
  out.push(`Dropped (valid, left out): ${sum.dropped.length}`);
  out.push(`Skipped (not sudoku):    ${sum.skipped.length}`);
  out.push(`Need the Dragon rule:    ${sum.needsDragon} of ${sum.ok} graded`, '');
  out.push('Tier spread (tier = hardest technique needed):');
  sum.tiers.forEach((n, i) => {
    const names = TECHNIQUES.filter((t) => t.tier === i + 1).map((t) => t.name).join(', ');
    out.push(`  tier ${i + 1}: ${String(n).padStart(6)}   (${names})`);
  });
  const list = (title, rows, fmt) => {
    if (!rows.length) return;
    out.push('', `${title} (${rows.length}):`);
    for (const r of rows) out.push(`  line ${r.line}  ${r.id || '(no id)'}: ${fmt(r)}`);
  };
  list('FAILED', sum.failed, (r) => r.errors.join('; '));
  list('Dropped', sum.dropped, (r) => r.reason);
  list('Skipped', sum.skipped, (r) => r.reason);
  list('Warnings', sum.warned, (r) => r.warnings.join('; '));
  return out.join('\n') + '\n';
}

export function defaultOutputs(input) {
  const dir = dirname(input), name = basename(input, extname(input));
  return { graded: join(dir, `${name}.graded.csv`), report: join(dir, `${name}.report.txt`) };
}

export function main(argv, { log = console.log, err = console.error } = {}) {
  const opts = parseArgs(argv);
  if (opts.help) { log(USAGE); return 0; }
  if (opts.error) { err(`stinkdoku-grade: ${opts.error}\n\n${USAGE}`); return 2; }
  const input = resolve(opts.file);
  let parsed;
  try { parsed = parseCsv(readFileSync(input, 'utf8')); } catch (e) { err(`stinkdoku-grade: cannot read ${input}: ${e.message}`); return 2; }
  const { graded: defGraded, report } = defaultOutputs(input);
  const graded = opts.out ? resolve(opts.out) : defGraded;
  const started = Date.now(), tty = process.stderr.isTTY;
  const results = gradeAll(parsed.rows, opts, (done, total) => {
    if (tty && (done % 200 === 0 || done === total)) process.stderr.write(`\r  graded ${done} / ${total}`);
  });
  if (tty) process.stderr.write('\n');
  const sum = summarise(results);
  const wroteGraded = !sum.failed.length || opts.keepGoing;
  if (wroteGraded) writeFileSync(graded, renderGraded(playOrder(results.filter((r) => r.status === 'ok'))));
  writeFileSync(report, renderReport(sum, { input, graded, wroteGraded }));
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  log(`${sum.total} lines in ${secs}s: ${sum.ok} graded, ${sum.failed.length} failed, ${sum.dropped.length} dropped, ${sum.skipped.length} skipped.`);
  log(`Tiers 1-${MAX_TIER}: ${sum.tiers.join(' / ')}   Need the Dragon rule: ${sum.needsDragon} of ${sum.ok}`);
  if (wroteGraded) log(`Graded file: ${graded}`);
  else log('Graded file NOT written because some lines failed (see the report, or re-run with --keep-going).');
  log(`Report:      ${report}`);
  return sum.failed.length ? 1 : 0;
}

const self = fileURLToPath(import.meta.url);
let invoked = '';
try { invoked = process.argv[1] ? realpathSync(process.argv[1]) : ''; } catch { /* not run directly */ }
if (invoked === self) process.exitCode = main(process.argv.slice(2));

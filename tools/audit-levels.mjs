// tools/audit-levels.mjs
//
// StinkDoku campaign difficulty audit.
//
// Reads campaign levels through the first-generation level code that is kept
// as a frozen reference in test/legacy/js/levels.js (`levelPuzzle()`), solves
// each board with a logic-only solver and reports, per level: board size, a
// difficulty proxy score, the hardest implemented technique that was needed,
// how many steps that took, and whether the board has exactly one solution.
// Levels 1-250 are the same boards the app ships (app/src/core/parity.test.ts
// holds the app's level code to this one); past level 250 that code makes plain
// ungraded 9x9 boards, which the app does not use (see docs/LEVEL_DIFFICULTY.md).
//
// NOT part of the app: nothing here is served, cached or imported by `app/`.
// It is a developer tool and the source of the tables in
// docs/LEVEL_DIFFICULTY.md. It changes no level and no generation code.
//
// Two different claims are measured here, and they are NOT the same thing:
//   * "solved by the implemented techniques" — the board can be finished with
//     the four techniques below. Failing this does NOT mean the board needs
//     guessing: a stronger technique or a deeper lookahead may still solve it
//     by logic. It only means this solver ran out of moves.
//   * "score" — a weighted count of the deductions needed. It is a
//     SOLVER-COST PROXY used to order levels. It is not a measurement of how
//     hard people find a level (no human play-testing was done).
//
// Uniqueness and deduction soundness are checked independently of the shipped
// grader: uniqueness by exhaustive search (`countSolutions`), soundness by
// requiring every placed dragon to be in the true solution. Agreement with
// `rateLogic()` is only a consistency check that the shipped grader and this
// tool still describe the same ladder — it is not proof that either is right.
//
// Usage:
//   node tools/audit-levels.mjs                    # summary + flags, levels 1..260
//   node tools/audit-levels.mjs --from 1 --to 250  # graded campaign only
//   node tools/audit-levels.mjs --json             # machine-readable rows
//   node tools/audit-levels.mjs --md               # markdown blocks for the doc
//   node tools/audit-levels.mjs --update-doc       # rewrite those blocks inside
//                                                  # docs/LEVEL_DIFFICULTY.md
//
// Exit code 1 if any audited level is non-unique, unsound (a placed dragon is
// not a real dragon), disagrees with the shipped grader, or — inside the graded
// campaign (levels 1..GRADED_UNTIL) — is not solved by the implemented
// techniques or sits outside its difficulty cap.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { levelPuzzle, rateLogic, levelCap, GRADED_UNTIL, isTutorialLevel } from '../test/legacy/js/levels.js';
import { countSolutions } from '../src/shared/puzzle.js';

export const DEFAULT_FROM = 1;
/** Why 260: the graded campaign is levels 1-250 (5x5..9x9); the ten levels after it are a sample of the plain 9x9 tail. */
export const DEFAULT_TO = 260;
export const DOC_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'LEVEL_DIFFICULTY.md');

// The technique ladder, cheapest first. Same four techniques (and weights) as
// `rateLogic()` in test/legacy/js/levels.js, which grades the campaign.
export const TECHNIQUES = ['single', 'line', 'reach', 'set'];
/** No implemented technique made progress; NOT the same as "needs guessing". */
export const OPEN = 'open';
export const LABEL = {
  single: 'single',
  line: 'line',
  reach: 'reach',
  set: 'set',
  open: 'not solved by the implemented techniques',
};
export const WEIGHT = { single: 1, line: 3, reach: 5, set: 8 };
const TIER = { single: 0, line: 1, reach: 2, set: 3, open: 4 };

const range = n => [...Array(n).keys()];

function combos(items, k) {
  const out = [];
  const pick = [];
  const walk = start => {
    if (pick.length === k) { out.push(pick.slice()); return; }
    for (let i = start; i < items.length; i++) { pick.push(items[i]); walk(i + 1); pick.pop(); }
  };
  walk(0);
  return out;
}
/**
 * Logic-only solver for a one-dragon-per-row/column/region board (dragons never
 * touch, not even diagonally). It never tries a move and backtracks: every
 * placement follows from a rule, so a placed dragon is always a real dragon.
 *
 * Techniques, cheapest first. The cheapest rule that applies is always used
 * first, so `technique` is the hardest rule the board actually needed:
 *   single — a row, column or color with exactly one cell left.
 *   line   — a color that fits in only one row/column owns that line (and the
 *            mirror: a line whose remaining cells all belong to one color).
 *   reach  — one step of "what if a dragon went here?": if that would leave a
 *            row, column or color with nowhere to go, the cell is dead.
 *   set    — k colors confined to k rows/columns (or the reverse), k >= 2.
 *
 * When no rule applies the board is reported as `open` — "not solved by the
 * implemented techniques". That is NOT a claim that it needs guessing.
 *
 * @returns {{solved:boolean, technique:string, tier:number, score:number,
 *   uses:{single:number,line:number,reach:number,set:number},
 *   placements:number[], eliminations:number, steps:number}}
 */
export function solveLogic(n, regions) {
  const alive = new Array(n * n).fill(true);
  const rowOf = i => Math.floor(i / n);
  const colOf = i => i % n;
  const rowDone = new Array(n).fill(false);
  const colDone = new Array(n).fill(false);
  const regDone = new Array(n).fill(false);
  const uses = { single: 0, line: 0, reach: 0, set: 0 };
  const placements = [];
  let eliminations = 0;

  const aliveWhere = pred => {
    const out = [];
    for (let i = 0; i < n * n; i++) if (alive[i] && pred(i)) out.push(i);
    return out;
  };
  const openRows = () => range(n).filter(r => !rowDone[r]);
  const openCols = () => range(n).filter(c => !colDone[c]);
  const openRegs = () => range(n).filter(g => !regDone[g]);
  const kill = list => {
    let changed = 0;
    for (const i of list) if (alive[i]) { alive[i] = false; changed++; }
    eliminations += changed;
    return changed > 0;
  };
  const place = i => {
    placements.push(i);
    rowDone[rowOf(i)] = true;
    colDone[colOf(i)] = true;
    regDone[regions[i]] = true;
    for (let j = 0; j < n * n; j++) {
      const touching = Math.abs(rowOf(j) - rowOf(i)) <= 1 && Math.abs(colOf(j) - colOf(i)) <= 1;
      if (rowOf(j) === rowOf(i) || colOf(j) === colOf(i) || regions[j] === regions[i] || touching) alive[j] = false;
    }
  };

  const single = () => {
    for (const r of openRows()) { const left = aliveWhere(i => rowOf(i) === r); if (left.length === 1) { place(left[0]); return true; } }
    for (const c of openCols()) { const left = aliveWhere(i => colOf(i) === c); if (left.length === 1) { place(left[0]); return true; } }
    for (const g of openRegs()) { const left = aliveWhere(i => regions[i] === g); if (left.length === 1) { place(left[0]); return true; } }
    return false;
  };

  // k colors inside k lines, and k lines belonging to k colors (k >= 1).
  const setRule = k => {
    const { rows, cols, regs } = { rows: openRows(), cols: openCols(), regs: openRegs() };
    for (const [lineOf, lines] of [[rowOf, rows], [colOf, cols]]) {
      for (const gs of combos(regs, k)) {
        const inGs = i => gs.includes(regions[i]);
        const used = new Set(aliveWhere(inGs).map(lineOf));
        if (used.size === k && kill(aliveWhere(i => used.has(lineOf(i)) && !inGs(i)))) return true;
      }
      for (const ls of combos(lines, k)) {
        const inLs = i => ls.includes(lineOf(i));
        const used = new Set(aliveWhere(inLs).map(i => regions[i]));
        if (used.size === k && kill(aliveWhere(i => used.has(regions[i]) && !inLs(i)))) return true;
      }
    }
    return false;
  };

  const reach = () => {
    const rows = openRows(), cols = openCols(), regs = openRegs();
    for (let i = 0; i < n * n; i++) {
      if (!alive[i]) continue;
      const r = rowOf(i), c = colOf(i), g = regions[i];
      const gone = j => rowOf(j) === r || colOf(j) === c || regions[j] === g
        || (Math.abs(rowOf(j) - r) <= 1 && Math.abs(colOf(j) - c) <= 1);
      const rest = aliveWhere(j => !gone(j));
      const rowsLeft = new Set(rest.map(rowOf));
      const colsLeft = new Set(rest.map(colOf));
      const regsLeft = new Set(rest.map(j => regions[j]));
      const stranded = rows.some(x => x !== r && !rowsLeft.has(x))
        || cols.some(x => x !== c && !colsLeft.has(x))
        || regs.some(x => x !== g && !regsLeft.has(x));
      if (stranded) { alive[i] = false; eliminations++; return true; }
    }
    return false;
  };

  let guard = 0;
  while (placements.length < n && guard++ < 500) {
    if (single()) { uses.single++; continue; }
    if (setRule(1)) { uses.line++; continue; }
    if (reach()) { uses.reach++; continue; }
    let hit = false;
    const regsOpen = openRegs().length;
    for (let k = 2; k <= Math.max(2, Math.floor(regsOpen / 2)) && !hit; k++) hit = setRule(k);
    if (hit) { uses.set++; continue; }
    break;
  }

  const solved = placements.length === n;
  const technique = !solved ? OPEN
    : uses.set ? 'set' : uses.reach ? 'reach' : uses.line ? 'line' : 'single';
  const score = solved ? TECHNIQUES.reduce((total, t) => total + uses[t] * WEIGHT[t], 0) : Infinity;
  return {
    solved, technique, tier: TIER[technique], score, uses, placements,
    eliminations, steps: placements.length + eliminations,
  };
}

/**
 * Audit one campaign level, exactly as the game builds it (`levelPuzzle`).
 *
 * Independent checks — these are what make the report trustworthy:
 *   unique             — exhaustive search finds exactly one solution, and it
 *                        is the stored solution.
 *   sound              — every dragon the solver placed is in the true solution
 *                        (and no cell twice). Required on every board, including
 *                        the ones the solver cannot finish.
 *   complete           — only when solved: all n dragons placed. A board that is
 *                        not solved only has to place a correct *subset*.
 *   inCap              — graded campaign only: technique and score inside
 *                        `levelCap(level)`.
 *
 * Consistency check (NOT proof of correctness): `consistent` says only that the
 * shipped grader `rateLogic()` in test/legacy/js/levels.js still describes the same
 * ladder as this tool. Correctness comes from `countSolutions` and `sound`.
 */
export function auditLevel(level) {
  const puzzle = levelPuzzle(level);
  const { n, regions, solution } = puzzle;
  const mine = solveLogic(n, regions);
  const shipped = rateLogic(n, regions);
  const found = countSolutions(n, regions);
  const truth = new Set(solution.map((c, r) => r * n + c));
  const unique = found.count === 1;
  const storedIsTheSolution = unique && found.first.every((c, r) => c === solution[r]);
  const sound = mine.placements.every(i => truth.has(i))
    && new Set(mine.placements).size === mine.placements.length;
  const { maxTier, maxScore } = levelCap(level);
  const graded = level <= GRADED_UNTIL && !isTutorialLevel(level);
  const consistent = shipped.solved === mine.solved && shipped.tier === mine.tier
    && shipped.score === mine.score && TECHNIQUES.every(t => shipped.uses[t] === mine.uses[t]);
  return {
    level,
    n,
    tutorial: isTutorialLevel(level),
    graded,
    score: mine.score,
    technique: mine.technique,
    tier: mine.tier,
    uses: mine.uses,
    placements: mine.placements,
    eliminations: mine.eliminations,
    steps: mine.steps,
    solved: mine.solved,
    complete: mine.solved && mine.placements.length === n,
    unique,
    storedIsTheSolution,
    sound,
    cap: maxScore,
    maxTier,
    inCap: graded ? mine.tier <= maxTier && mine.score <= maxScore : null,
    consistent,
  };
}

export function auditRange(from = DEFAULT_FROM, to = DEFAULT_TO) {
  const rows = [];
  for (let level = from; level <= to; level++) rows.push(auditLevel(level));
  return rows;
}

export const isScore = value => typeof value === 'number' && Number.isFinite(value);

/**
 * Adjacent-level comparison — what "easier than the one before it" means here.
 * Only levels of the SAME board size are compared: a bigger board is harder on
 * its own, so a jump from 4x4 to 5x5 is reported as a size change, not a drop.
 */
export function findOutOfOrder(rows) {
  const drops = [];
  const sizeResets = [];
  const tierRegressions = [];
  for (let k = 1; k < rows.length; k++) {
    const prev = rows[k - 1];
    const row = rows[k];
    if (prev.n !== row.n) {
      sizeResets.push({
        level: row.level,
        previous: prev.level,
        fromSize: prev.n,
        toSize: row.n,
        fromScore: prev.score,
        toScore: row.score,
        delta: row.score - prev.score,
      });
      continue;
    }
    if (isScore(prev.score) && isScore(row.score) && row.score < prev.score) {
      const drop = prev.score - row.score;
      drops.push({
        level: row.level,
        previous: prev.level,
        fromScore: prev.score,
        toScore: row.score,
        drop,
        pct: Math.round((100 * drop) / prev.score),
      });
    }
    if (prev.solved && row.solved && row.tier < prev.tier) {
      tierRegressions.push({
        level: row.level,
        previous: prev.level,
        fromTechnique: prev.technique,
        toTechnique: row.technique,
      });
    }
  }
  return { drops, sizeResets, tierRegressions };
}

/**
 * Ordering stats for a set of rows. `comparable` is the number of same-size
 * adjacent pairs where both levels have a score (a pair with a board the solver
 * cannot finish has no score to compare, so it is counted but not compared).
 */
export function orderingStats(rows) {
  const { drops, sizeResets, tierRegressions } = findOutOfOrder(rows);
  const pairs = Math.max(0, rows.length - 1 - sizeResets.length);
  let skipped = 0;
  for (let k = 1; k < rows.length; k++) {
    const prev = rows[k - 1];
    const row = rows[k];
    if (prev.n === row.n && (!isScore(prev.score) || !isScore(row.score))) skipped++;
  }
  const comparable = Math.max(0, pairs - skipped);
  const dropSum = drops.reduce((total, d) => total + d.drop, 0);
  return {
    pairs,
    skipped,
    comparable,
    drops,
    dropCount: drops.length,
    dropPct: comparable ? Math.round((1000 * drops.length) / comparable) / 10 : 0,
    meanDrop: drops.length ? Math.round((10 * dropSum) / drops.length) / 10 : 0,
    biggestDrop: drops.reduce((best, d) => (!best || d.drop > best.drop ? d : best), null),
    biggestRelativeDrop: drops.reduce((best, d) => (!best || d.pct > best.pct ? d : best), null),
    sizeResets,
    tierRegressions,
  };
}

/** Totals and flags for a set of audited rows. */
export function summarise(rows) {
  const gradedRows = rows.filter(r => r.level <= GRADED_UNTIL);
  const tailRows = rows.filter(r => r.level > GRADED_UNTIL);
  const open = rows.filter(r => !r.solved).map(r => r.level);
  const histogram = list => {
    const counts = { single: 0, line: 0, reach: 0, set: 0, [OPEN]: 0 };
    for (const row of list) counts[row.technique]++;
    return counts;
  };
  const sizes = {};
  for (const row of rows) sizes[row.n] = (sizes[row.n] || 0) + 1;
  return {
    from: rows.length ? rows[0].level : null,
    to: rows.length ? rows[rows.length - 1].level : null,
    levels: rows.length,
    sizes,
    ...orderingStats(rows),
    bands: { graded: orderingStats(gradedRows), tail: orderingStats(tailRows) },
    open,
    openPct: rows.length ? Math.round((1000 * open.length) / rows.length) / 10 : 0,
    gradedOpen: gradedRows.filter(r => !r.solved).map(r => r.level),
    nonUnique: rows.filter(r => !r.unique).map(r => r.level),
    storedMismatch: rows.filter(r => !r.storedIsTheSolution).map(r => r.level),
    unsound: rows.filter(r => !r.sound).map(r => r.level),
    inconsistent: rows.filter(r => !r.consistent).map(r => r.level),
    overCap: gradedRows.filter(r => r.inCap === false).map(r => r.level),
    histogram: { graded: histogram(gradedRows), tail: histogram(tailRows) },
    totalSteps: rows.reduce((total, row) => total + row.steps, 0),
  };
}

/**
 * Hard failures. These fail the CLI (exit 1) and the test suite; they are not
 * "nice to know" numbers.
 */
export function findProblems(rows, summary = summarise(rows)) {
  const problems = [];
  const list = ids => ids.join(', ');
  if (summary.nonUnique.length) problems.push(`${summary.nonUnique.length} level(s) without exactly one solution: ${list(summary.nonUnique)}`);
  if (summary.storedMismatch.length) problems.push(`${summary.storedMismatch.length} level(s) whose stored solution is not the unique one: ${list(summary.storedMismatch)}`);
  if (summary.unsound.length) problems.push(`${summary.unsound.length} level(s) where the solver placed a cell that is not a dragon: ${list(summary.unsound)}`);
  if (summary.inconsistent.length) problems.push(`${summary.inconsistent.length} level(s) where this tool and rateLogic() disagree: ${list(summary.inconsistent)}`);
  if (summary.gradedOpen.length) problems.push(`${summary.gradedOpen.length} graded level(s) not solved by the implemented techniques: ${list(summary.gradedOpen)}`);
  if (summary.overCap.length) problems.push(`${summary.overCap.length} graded level(s) outside their difficulty cap: ${list(summary.overCap)}`);
  return problems;
}

// ---- Report rendering -------------------------------------------------------
// Everything below is deterministic: the same campaign always renders the same
// bytes, so the doc can be diffed and a test can prove the doc is current.

const sizeLabel = n => `${n}x${n}`;
const scoreLabel = row => (isScore(row.score) ? String(row.score) : 'n/a');
const capLabel = row => (row.tutorial ? 'tutorial' : row.graded ? String(row.cap) : 'ungraded');
const stepsLabel = row => TECHNIQUES.map(t => row.uses[t]).join('/');
const techniqueLabel = row => LABEL[row.technique];

/** "vs previous" cell: how this level compares with the level before it. */
function previousLabel(prev, row) {
  if (!prev) return 'n/a (first)';
  if (prev.n !== row.n) return `n/a (${sizeLabel(prev.n)} to ${sizeLabel(row.n)})`;
  if (!isScore(prev.score) || !isScore(row.score)) return 'n/a';
  const delta = row.score - prev.score;
  return delta === 0 ? '0' : delta > 0 ? `+${delta}` : String(delta);
}

export function renderTable(rows, previous = null) {
  const lines = [
    '| # | Size | Score (proxy) | Hardest technique | Steps (single/line/reach/set) | Unique | Cap | vs previous |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  rows.forEach((row, k) => {
    const prev = k === 0 ? previous : rows[k - 1];
    lines.push(`| ${row.level} | ${sizeLabel(row.n)} | ${scoreLabel(row)} | ${techniqueLabel(row)} | ${stepsLabel(row)} | ${row.unique ? 'yes' : 'no'} | ${capLabel(row)} | ${previousLabel(prev, row)} |`);
  });
  return lines.join('\n');
}

export function renderSummary(summary) {
  const hist = counts => `single ${counts.single}, line ${counts.line}, reach ${counts.reach}, set ${counts.set}, not solved ${counts[OPEN]}`;
  const sizes = Object.keys(summary.sizes).sort((a, b) => a - b)
    .map(size => `${sizeLabel(Number(size))} ${summary.sizes[size]}`).join(', ');
  // One column per band that the audited range actually covers.
  const columns = [];
  const addColumn = (label, from, to, counts) => {
    const boards = Object.values(counts).reduce((a, b) => a + b, 0);
    const countIn = list => list.filter(l => l >= from && l <= to).length;
    columns.push({
      label,
      boards,
      techniques: hist(counts),
      unique: boards - countIn(summary.nonUnique),
      sound: boards - countIn(summary.unsound),
      open: countIn(summary.open),
    });
  };
  if (summary.from <= GRADED_UNTIL) {
    addColumn(`Levels ${summary.from}-${Math.min(summary.to, GRADED_UNTIL)} (graded campaign)`, 1, GRADED_UNTIL, summary.histogram.graded);
  }
  if (summary.to > GRADED_UNTIL) {
    addColumn(`Levels ${GRADED_UNTIL + 1}-${summary.to} (ungraded tail)`, GRADED_UNTIL + 1, summary.to, summary.histogram.tail);
  }
  const line = (label, pick) => `| ${label} | ${columns.map(column => pick(column)).join(' | ')} |`;
  const lines = [
    `**Levels audited: ${summary.from}-${summary.to}** (${summary.levels} boards: ${sizes}).`,
    '',
    `| | ${columns.map(column => column.label).join(' | ')} |`,
    `| --- |${columns.map(() => ' --- |').join('')}`,
    line('Boards', column => column.boards),
    line('Hardest technique needed', column => column.techniques),
    line('Exactly one solution', column => `${column.unique}/${column.boards}`),
    line('Sound (never placed a wrong dragon)', column => `${column.sound}/${column.boards}`),
    line('Not solved by the implemented techniques', column => column.open),
    '',
  ];
  if (summary.levels > 1) {
    const describe = (label, stats) => {
      const parts = [`${stats.dropCount} of ${stats.comparable} comparable steps (${stats.dropPct}%) get easier than the level before`];
      if (stats.biggestDrop) {
        const big = stats.biggestDrop;
        parts.push(`biggest L${big.previous} to L${big.level} (${big.fromScore} to ${big.toScore}, -${big.drop})`);
      }
      if (stats.skipped) parts.push(`${stats.skipped} step(s) skipped because a board has no score`);
      parts.push(`${stats.tierRegressions.length} step(s) drop a technique tier`);
      return `- **${label}:** ${parts.join('; ')}.`;
    };
    lines.push('**Ordering, compared only with the level before it on the same board size:**', '');
    if (summary.from <= GRADED_UNTIL) {
      lines.push(describe(`levels ${summary.from}-${Math.min(summary.to, GRADED_UNTIL)}`, summary.bands.graded));
    }
    if (summary.to > GRADED_UNTIL) {
      lines.push(describe(`levels ${Math.max(summary.from, GRADED_UNTIL + 1)}-${summary.to}`, summary.bands.tail));
    }
    lines.push('', `${summary.sizeResets.length} board-size change(s) are listed separately in the out-of-order section.`);
  }
  return lines.join('\n');
}

export function renderOutOfOrder(summary) {
  const lines = ['**Levels easier than the one before them** (compared only within the same board size).', ''];
  if (!summary.drops.length) {
    lines.push('None.');
  } else {
    lines.push('| Easier level | Than level | Score | Drop |', '| --- | --- | --- | --- |');
    for (const drop of summary.drops) {
      lines.push(`| ${drop.level} | ${drop.previous} | ${drop.fromScore} to ${drop.toScore} | -${drop.drop} |`);
    }
  }
  lines.push('', `**Steps that drop a technique tier (${summary.tierRegressions.length}).**`, '');
  if (!summary.tierRegressions.length) {
    lines.push('None.');
  } else {
    lines.push('| Easier level | Than level | Hardest technique |', '| --- | --- | --- |');
    for (const tier of summary.tierRegressions) {
      lines.push(`| ${tier.level} | ${tier.previous} | ${tier.fromTechnique} to ${tier.toTechnique} |`);
    }
  }
  lines.push('', '**Board-size changes** (a bigger board is harder on its own, so these are not counted as drops).', '');
  if (!summary.sizeResets.length) {
    lines.push('None in range.');
  } else {
    lines.push('| Level | Board | Score |', '| --- | --- | --- |');
    for (const reset of summary.sizeResets) {
      lines.push(`| ${reset.level} | ${sizeLabel(reset.fromSize)} to ${sizeLabel(reset.toSize)} | ${reset.fromScore} to ${reset.toScore} |`);
    }
  }
  return lines.join('\n');
}

/** The four blocks embedded in docs/LEVEL_DIFFICULTY.md, keyed by marker name. */
export function renderBlocks(rows) {
  const summary = summarise(rows);
  const graded = rows.filter(r => r.level <= GRADED_UNTIL);
  const tail = rows.filter(r => r.level > GRADED_UNTIL);
  return {
    summary: renderSummary(summary),
    graded: graded.length ? renderTable(graded) : '_(no graded levels in range)_',
    tail: tail.length ? renderTable(tail, graded[graded.length - 1] || null) : '_(no levels past the graded campaign in range)_',
    'out-of-order': renderOutOfOrder(summary),
  };
}

const markers = name => ({ start: `<!-- audit:begin ${name} -->`, end: `<!-- audit:end ${name} -->` });

/** Replace every marked block in `doc` with the freshly rendered one. */
export function applyBlocks(doc, blocks) {
  let out = doc;
  for (const [name, body] of Object.entries(blocks)) {
    const { start, end } = markers(name);
    const from = out.indexOf(start);
    const to = out.indexOf(end, from + start.length);
    if (from < 0 || to < 0) throw new Error(`docs/LEVEL_DIFFICULTY.md is missing the "${name}" audit markers`);
    out = out.slice(0, from + start.length) + '\n' + body + '\n' + out.slice(to);
  }
  return out;
}

/** The markers plus their contents, as printed by `--md`. */
export function renderDocument(blocks) {
  return Object.entries(blocks)
    .map(([name, body]) => `${markers(name).start}\n${body}\n${markers(name).end}`)
    .join('\n\n');
}

// ---- CLI --------------------------------------------------------------------

export const USAGE = `StinkDoku level difficulty audit

  node tools/audit-levels.mjs [--from N] [--to N] [--json | --md | --update-doc]

  --from N       first level to audit (default ${DEFAULT_FROM})
  --to N         last level to audit (default ${DEFAULT_TO})
  --json         print the rows and the summary as JSON
  --md           print the markdown blocks for docs/LEVEL_DIFFICULTY.md
  --update-doc   rewrite those blocks inside docs/LEVEL_DIFFICULTY.md
  --help         this text

Scores are a solver-cost proxy for ordering levels, not a measure of how hard
players find a level. "Not solved by the implemented techniques" is not a claim
that a board needs guessing.

Exit code 1 if a level is non-unique, unsound, disagrees with the shipped
grader, or - for levels 1-${GRADED_UNTIL} - is not solved by the implemented
techniques or sits outside its difficulty cap.`;

export function parseArgs(argv) {
  const options = { from: DEFAULT_FROM, to: DEFAULT_TO, json: false, md: false, updateDoc: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--from' || arg === '--to') {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1) throw new Error(`${arg} needs a whole number >= 1`);
      options[arg === '--from' ? 'from' : 'to'] = value;
    } else if (arg === '--json') options.json = true;
    else if (arg === '--md') options.md = true;
    else if (arg === '--update-doc') options.updateDoc = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (options.to < options.from) throw new Error('--to must be >= --from');
  return options;
}

/** Audit a range and describe it. Used by the CLI and by the tests. */
export function runAudit(options = {}) {
  const from = options.from ?? DEFAULT_FROM;
  const to = options.to ?? DEFAULT_TO;
  const rows = auditRange(from, to);
  const summary = summarise(rows);
  return { rows, summary, blocks: renderBlocks(rows), problems: findProblems(rows, summary) };
}

export function printReport({ rows, summary, problems }, log = console.log) {
  const hist = counts => TECHNIQUES.map(t => `${t} ${counts[t]}`).concat(`not solved ${counts[OPEN]}`).join(', ');
  const sizes = Object.keys(summary.sizes).sort((a, b) => a - b).map(size => `${sizeLabel(Number(size))} ${summary.sizes[size]}`).join(', ');
  log(`StinkDoku level difficulty audit - levels ${summary.from}..${summary.to}`);
  log(`  boards: ${sizes}`);
  log(`  levels 1-${GRADED_UNTIL}: ${hist(summary.histogram.graded)}`);
  log(`  levels ${GRADED_UNTIL + 1}-${summary.to}: ${hist(summary.histogram.tail)}`);
  log(`  unique: ${summary.levels - summary.nonUnique.length}/${summary.levels}; sound: ${summary.levels - summary.unsound.length}/${summary.levels}; matches rateLogic(): ${summary.levels - summary.inconsistent.length}/${summary.levels}`);
  const bandLine = (label, stats) => {
    const big = stats.biggestDrop
      ? `, biggest L${stats.biggestDrop.previous} to L${stats.biggestDrop.level} (${stats.biggestDrop.fromScore} to ${stats.biggestDrop.toScore}, -${stats.biggestDrop.drop})`
      : '';
    return `  ${label}: ${stats.dropCount}/${stats.comparable} comparable steps get easier (${stats.dropPct}%)${big}; ${stats.tierRegressions.length} tier regression(s)`;
  };
  log(bandLine(`levels 1-${GRADED_UNTIL}`, summary.bands.graded));
  if (summary.to > GRADED_UNTIL) log(bandLine(`levels ${GRADED_UNTIL + 1}-${summary.to}`, summary.bands.tail));
  log(`  board-size changes: ${summary.sizeResets.length}`);
  if (summary.open.length) log(`  not solved by the implemented techniques (${summary.open.length}): ${summary.open.join(', ')}`);
  for (const problem of problems) log(`  PROBLEM ${problem}`);
  log(problems.length ? 'FAIL' : 'OK');
}

export function main(argv = process.argv.slice(2), log = console.log) {
  const options = parseArgs(argv);
  if (options.help) { log(USAGE); return 0; }
  const audit = runAudit(options);
  if (options.json) {
    log(JSON.stringify({
      summary: audit.summary,
      problems: audit.problems,
      rows: audit.rows.map(row => ({ ...row, placements: row.placements.length })),
    }, null, 2));
  } else if (options.md) {
    log(renderDocument(audit.blocks));
  } else if (options.updateDoc) {
    const doc = readFileSync(DOC_PATH, 'utf8');
    const next = applyBlocks(doc, audit.blocks);
    if (next === doc) log('docs/LEVEL_DIFFICULTY.md already up to date');
    else { writeFileSync(DOC_PATH, next); log('docs/LEVEL_DIFFICULTY.md updated'); }
  } else {
    printReport(audit, log);
  }
  return audit.problems.length ? 1 : 0;
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`audit-levels: ${error.message}`);
    process.exitCode = 2;
  }
}


// Campaign levels (tutorial + a precomputed, smoothly graded ramp through 9x9).
//
// Levels 1-3 are hand-made 5x5 tutorial puzzles. From level 4 on, a level is a generated puzzle
// that a person can solve with logic alone (no guessing). Daily and race puzzles do NOT use this
// file: they call generate() directly, so their output is unchanged.
import { generate, hashString, levelSize } from '../../../src/shared/puzzle.js';
import { CAMPAIGN_FIRST, CAMPAIGN_LAST, CAMPAIGN_ATTEMPTS, CAMPAIGN_SCORES } from './campaign-table.js';

// ---- Logic solver / difficulty score ---------------------------------------
// Techniques, cheapest first:
//   single  (weight 1) — a row, column or colour has only one place left: put the dragon there.
//   line    (weight 3) — a colour that fits in only one row/column rules out the rest of that
//                        line for other colours (and the reverse: a line that fits only one colour).
//   reach   (weight 5) — a cell where a dragon would leave some row, column or colour with nowhere
//                        to go cannot hold a dragon (one step of "what if", no guessing).
//   set     (weight 8) — k colours that fit in only k rows/columns (or the reverse) own those lines.
// Placing a dragon crosses out its row, column, colour and the 8 touching cells.
// "Guessing" = none of the above makes progress.
const WEIGHT = { single: 1, line: 3, reach: 5, set: 8 };
const TIER = { single: 0, line: 1, reach: 2, set: 3, guess: 4 };

function combos(items, k) {
  const out = [];
  const rec = (start, pick) => {
    if (pick.length === k) { out.push(pick.slice()); return; }
    for (let i = start; i < items.length; i++) { pick.push(items[i]); rec(i + 1, pick); pick.pop(); }
  };
  rec(0, []);
  return out;
}

/**
 * @returns {{solved:boolean, tier:number, score:number, uses:{single:number,line:number,reach:number,set:number}}}
 *   tier: hardest technique needed (0 singles, 1 lines, 2 reach, 3 sets); 4 when it needs guessing.
 *   score: weighted sum of technique uses (Infinity when unsolved without guessing).
 */
export function rateLogic(n, regions) {
  const cand = Array(n * n).fill(true);
  const placed = [];
  const uses = { single: 0, line: 0, reach: 0, set: 0 };
  const rowOf = i => Math.floor(i / n), colOf = i => i % n;
  const rowsDone = new Set(), colsDone = new Set(), regDone = new Set();
  const cells = pred => { const o = []; for (let i = 0; i < n * n; i++) if (cand[i] && pred(i)) o.push(i); return o; };

  const place = i => {
    placed.push(i);
    rowsDone.add(rowOf(i)); colsDone.add(colOf(i)); regDone.add(regions[i]);
    for (let j = 0; j < n * n; j++) {
      if (rowOf(j) === rowOf(i) || colOf(j) === colOf(i) || regions[j] === regions[i]
        || (Math.abs(rowOf(j) - rowOf(i)) <= 1 && Math.abs(colOf(j) - colOf(i)) <= 1)) cand[j] = false;
    }
  };
  const kill = (list) => { let changed = false; for (const j of list) if (cand[j]) { cand[j] = false; changed = true; } return changed; };

  const trySingle = () => {
    for (let r = 0; r < n; r++) if (!rowsDone.has(r)) { const c = cells(i => rowOf(i) === r); if (c.length === 1) { place(c[0]); return true; } }
    for (let k = 0; k < n; k++) if (!colsDone.has(k)) { const c = cells(i => colOf(i) === k); if (c.length === 1) { place(c[0]); return true; } }
    for (let g = 0; g < n; g++) if (!regDone.has(g)) { const c = cells(i => regions[i] === g); if (c.length === 1) { place(c[0]); return true; } }
    return false;
  };
  const regs = () => [...Array(n).keys()].filter(g => !regDone.has(g));
  const rows = () => [...Array(n).keys()].filter(r => !rowsDone.has(r));
  const cols = () => [...Array(n).keys()].filter(c => !colsDone.has(c));

  // k colours confined to k lines (rows or columns) / k lines confined to k colours.
  const trySets = k => {
    for (const lineOf of [rowOf, colOf]) {
      const lines = lineOf === rowOf ? rows() : cols();
      for (const gs of combos(regs(), k)) {
        const ls = new Set();
        for (const i of cells(i => gs.includes(regions[i]))) ls.add(lineOf(i));
        if (ls.size === k && kill(cells(i => ls.has(lineOf(i)) && !gs.includes(regions[i])))) return true;
      }
      for (const ls of combos(lines, k)) {
        const gs = new Set();
        for (const i of cells(i => ls.includes(lineOf(i)))) gs.add(regions[i]);
        if (gs.size === k && kill(cells(i => gs.has(regions[i]) && !ls.includes(lineOf(i))))) return true;
      }
    }
    return false;
  };

  // A dragon on cell i would leave an open row/column/colour with no candidate left.
  const trySuffocate = () => {
    for (let i = 0; i < n * n; i++) {
      if (!cand[i]) continue;
      const r = rowOf(i), c = colOf(i), g = regions[i];
      const gone = j => rowOf(j) === r || colOf(j) === c || regions[j] === g || (Math.abs(rowOf(j) - r) <= 1 && Math.abs(colOf(j) - c) <= 1);
      const left = cells(j => !gone(j));
      const rs = new Set(left.map(rowOf)), cs = new Set(left.map(colOf)), gs = new Set(left.map(j => regions[j]));
      if (rows().some(x => x !== r && !rs.has(x)) || cols().some(x => x !== c && !cs.has(x)) || regs().some(x => x !== g && !gs.has(x))) {
        cand[i] = false; return true;
      }
    }
    return false;
  };

  let guard = 0;
  while (placed.length < n && guard++ < 500) {
    if (trySingle()) { uses.single++; continue; }
    if (trySets(1)) { uses.line++; continue; }
    if (trySuffocate()) { uses.reach++; continue; }
    let hit = false;
    for (let k = 2; k <= Math.max(2, Math.floor(regs().length / 2)) && !hit; k++) hit = trySets(k);
    if (hit) { uses.set++; continue; }
    break; // would need a guess
  }
  const solved = placed.length === n;
  const tier = !solved ? TIER.guess : uses.set ? TIER.set : uses.reach ? TIER.reach : uses.line ? TIER.line : TIER.single;
  const score = solved ? uses.single * WEIGHT.single + uses.line * WEIGHT.line + uses.reach * WEIGHT.reach + uses.set * WEIGHT.set : Infinity;
  return { solved, tier, score, uses };
}

// ---- Tutorial (levels 1-3) --------------------------------------------------
// Hand-made 5x5 puzzles (the campaign starts at 5x5), each with exactly one solution and solved by
// logic alone, each paired with one rule. The boards are literals: they never depend on generate().
const fromRows = rows => rows.split('/').flatMap(r => [...r].map(Number));
export const TUTORIAL = [
  { n: 5, regions: fromRows('20000/22133/24443/24333/24444'), solution: [4, 2, 0, 3, 1],
    tip: 'Tip: every row and every column gets exactly one dragon.' },
  { n: 5, regions: fromRows('31100/31110/33320/34400/44444'), solution: [4, 1, 3, 0, 2],
    tip: 'Tip: every colored area gets exactly one dragon too.' },
  { n: 5, regions: fromRows('00000/20103/22203/24433/24433'), solution: [4, 2, 0, 3, 1],
    tip: 'Tip: dragons can’t touch — not even diagonally.' },
];
export const isTutorialLevel = level => level >= 1 && level <= TUTORIAL.length;

/** Losses on one level before the "Skip this level" button appears. */
export const SKIP_AFTER_LOSSES = 2;
/**
 * A player stuck on a campaign level may skip it once they have lost it SKIP_AFTER_LOSSES
 * times. Tutorial levels 1-3 never offer a skip (they still cost puff power and can fail).
 */
export const canSkipLevel = (level, losses) => !isTutorialLevel(level) && losses >= SKIP_AFTER_LOSSES;
export const tutorialTip = level => (level >= 1 && level <= TUTORIAL.length ? TUTORIAL[level - 1].tip : null);

// ---- Graded campaign (build 11) ----------------------------------------------
// Levels 1-3: hand-made 5x5 tutorial. Levels 4-250: a generated board chosen OFFLINE (see
// tools/build-campaign.mjs) from many candidate seeds, so the ramp is smooth and no search runs on the
// device: levelPuzzle() is one generate() with the attempt stored in campaign-table.js. Levels past
// GRADED_UNTIL are plain endless 9x9 boards (attempt 0).
export const GRADED_UNTIL = CAMPAIGN_LAST; // 250

/** Hardest logic technique a graded level may need: 2 (no sets) up to level 32, 3 after that. Never guessing. */
export const levelMaxTier = level => (level <= 32 ? 2 : 3);

/**
 * Limits a level is audited against (tools/audit-levels.mjs): its technique tier and the score of the
 * board shipped for it (the table is the source of truth, so a shipped level is exactly at its cap).
 * Past the graded range there is no cap.
 */
export const levelCap = level => (level >= CAMPAIGN_FIRST && level <= CAMPAIGN_LAST
  ? { maxTier: levelMaxTier(level), maxScore: CAMPAIGN_SCORES[level - CAMPAIGN_FIRST] }
  : { maxTier: 4, maxScore: Infinity });

export const seedFor = (level, k) => hashString(k === 0 ? 'level-' + level : 'level-' + level + '#' + k);

/** Attempt (salt) used for a level; 0 outside the graded table. */
export const attemptFor = level => (level >= CAMPAIGN_FIRST && level <= CAMPAIGN_LAST ? (CAMPAIGN_ATTEMPTS[level - CAMPAIGN_FIRST] | 0) : 0);

/** The puzzle for a campaign level. Deterministic, and cheap: exactly one generate(). */
export function levelPuzzle(level) {
  if (level >= 1 && level <= TUTORIAL.length) {
    const t = TUTORIAL[level - 1];
    return { n: t.n, regions: t.regions.slice(), solution: t.solution.slice() };
  }
  return generate(levelSize(level), seedFor(level, attemptFor(level)));
}

/** True when a saved in-progress puzzle is the same board as the one now generated for the level. */
export function samePuzzle(a, b) {
  return Boolean(a && b && a.n === b.n
    && Array.isArray(a.regions) && Array.isArray(a.solution)
    && a.regions.join() === b.regions.join() && a.solution.join() === b.solution.join());
}

// Daily Sudoku — pack checks and the day schedule (pure, unit-tested).
//
// Input is a `stinkdoku.sudoku-daily.v1` pack from the stinkdoku-platform repo
// (schemas/sudoku-daily-pack.v1.md). Remote data is untrusted: every puzzle is
// re-checked here before it is shown, and a bad puzzle is dropped on its own.
// The client never generates or re-rates puzzles.

export const PACK_FORMAT = 'stinkdoku.sudoku-daily.v1';
export const PACK_SCHEMA_VERSION = 1;
export const MANIFEST_SCHEMA_VERSION = 2;
export const TIERS = ['easy', 'medium', 'hard', 'expert', 'extreme'];
export const TIER_LABELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard', expert: 'Expert', extreme: 'Extreme' };
export const MAX_PUZZLES = 2000;

const ROW = i => Math.floor(i / 9), COL = i => i % 9, BOX = i => Math.floor(ROW(i) / 3) * 3 + Math.floor(COL(i) / 3);
const DIGITS81 = /^[1-9]{81}$/, GIVENS81 = /^[0-9]{81}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Every row, column and 3×3 box holds 1-9 once. */
export function classicValid(sol) {
  if (typeof sol !== 'string' || !DIGITS81.test(sol)) return false;
  const seen = new Set();
  for (let i = 0; i < 81; i++) {
    const d = sol[i];
    for (const k of ['r' + ROW(i) + d, 'c' + COL(i) + d, 'b' + BOX(i) + d]) { if (seen.has(k)) return false; seen.add(k); }
  }
  return true;
}

/** No two equal digits touch diagonally (orthogonal neighbours already differ in a valid grid). */
export function antiKing(sol) {
  if (typeof sol !== 'string' || !DIGITS81.test(sol)) return false;
  for (let i = 0; i < 81; i++) {
    const r = ROW(i), c = COL(i);
    for (const [dr, dc] of [[1, -1], [1, 1]]) {
      const rr = r + dr, cc = c + dc;
      if (rr < 9 && cc >= 0 && cc < 9 && sol[rr * 9 + cc] === sol[i]) return false;
    }
  }
  return true;
}

export function givensMatch(givens, sol) {
  if (typeof givens !== 'string' || !GIVENS81.test(givens) || typeof sol !== 'string') return false;
  for (let i = 0; i < 81; i++) if (givens[i] !== '0' && givens[i] !== sol[i]) return false;
  return true;
}

/** Classic solutions of the givens, counting up to `limit` (bitmask backtracking, most-constrained cell first). */
export function countSolutions(givens, limit = 2) {
  const g = Array.from(givens, Number), rows = Array(9).fill(0), cols = Array(9).fill(0), boxes = Array(9).fill(0);
  for (let i = 0; i < 81; i++) {
    const d = g[i]; if (!d) continue;
    const bit = 1 << d;
    if ((rows[ROW(i)] | cols[COL(i)] | boxes[BOX(i)]) & bit) return 0;
    rows[ROW(i)] |= bit; cols[COL(i)] |= bit; boxes[BOX(i)] |= bit;
  }
  let count = 0;
  const popcount = x => { let n = 0; while (x) { x &= x - 1; n++; } return n; };
  const solve = () => {
    let best = -1, bestMask = 0, bestN = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const mask = ~(rows[ROW(i)] | cols[COL(i)] | boxes[BOX(i)]) & 0x3fe, n = popcount(mask);
      if (n < bestN) { best = i; bestMask = mask; bestN = n; if (n <= 1) break; }
    }
    if (best < 0) { count++; return; }
    for (let d = 1; d <= 9 && count < limit; d++) {
      const bit = 1 << d; if (!(bestMask & bit)) continue;
      const r = ROW(best), c = COL(best), b = BOX(best);
      g[best] = d; rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
      solve();
      g[best] = 0; rows[r] &= ~bit; cols[c] &= ~bit; boxes[b] &= ~bit;
    }
  };
  solve();
  return count;
}

/** Why a puzzle must not be shown, or null when it passes every check. */
export function puzzleProblem(p, days) {
  if (!p || typeof p !== 'object') return 'not an object';
  if (typeof p.id !== 'string' || !/^[0-9a-f]{16}$/.test(p.id)) return 'bad id';
  if (p.size !== 9 || p.boxRows !== 3 || p.boxCols !== 3) return 'not a 9×9 / 3×3 puzzle';
  if (!Number.isInteger(p.dayIndex) || p.dayIndex < 1 || p.dayIndex > days) return 'dayIndex out of range';
  if (!TIERS.includes(p.tier)) return 'unknown tier';
  if (typeof p.givens81 !== 'string' || !GIVENS81.test(p.givens81)) return 'bad givens81';
  if (!classicValid(p.solution81)) return 'solution is not classic-valid';
  if (!antiKing(p.solution81)) return 'solution is not anti-king';
  if (!givensMatch(p.givens81, p.solution81)) return 'givens do not match the solution';
  if (countSolutions(p.givens81, 2) !== 1) return 'givens do not have exactly one solution';
  return null;
}

/**
 * Checks a pack. Returns { ok, pack, puzzles, dropped, error }. `ok` is false (and `error` set)
 * when the pack as a whole is unusable; otherwise `puzzles` holds only puzzles that passed and
 * `dropped` lists {id, reason} for the rest.
 */
export function checkPack(raw) {
  const fail = error => ({ ok: false, error, pack: null, puzzles: [], dropped: [] });
  if (!raw || typeof raw !== 'object') return fail('pack is not an object');
  if (raw.schemaVersion !== PACK_SCHEMA_VERSION) return fail('unsupported schemaVersion ' + raw.schemaVersion);
  if (raw.format !== PACK_FORMAT) return fail('unsupported format');
  if (raw.size !== 9 || raw.boxRows !== 3 || raw.boxCols !== 3) return fail('pack is not 9×9 / 3×3');
  if (typeof raw.packId !== 'string' || !raw.packId) return fail('missing packId');
  if (!Number.isInteger(raw.days) || raw.days < 1 || raw.days > 3660) return fail('bad days');
  if (!Array.isArray(raw.puzzles) || !raw.puzzles.length || raw.puzzles.length > MAX_PUZZLES) return fail('bad puzzles array');
  const puzzles = [], dropped = [], ids = new Set(), slots = new Set();
  for (const p of raw.puzzles) {
    let reason = puzzleProblem(p, raw.days);
    if (!reason && ids.has(p.id)) reason = 'duplicate id';
    if (!reason && slots.has(p.dayIndex + '/' + p.tier)) reason = 'two puzzles for one day and tier';
    if (reason) { dropped.push({ id: p && p.id, reason }); continue; }
    ids.add(p.id); slots.add(p.dayIndex + '/' + p.tier);
    puzzles.push({ id: p.id, dayIndex: p.dayIndex, tier: p.tier, givens81: p.givens81, solution81: p.solution81, givenCount: p.givenCount, score: p.score });
  }
  if (!puzzles.length) return fail('no puzzle passed the checks');
  return { ok: true, error: null, pack: { packId: raw.packId, days: raw.days }, puzzles, dropped };
}

/**
 * Manifest v2: { schemaVersion: 2, startDate: 'YYYY-MM-DD' (UTC), packs: [{ packId, file, days }] }.
 *
 * `startDate` is the ONE launch setting: day 1 of the first pack. Packs run back to back in
 * list order (pack 2 starts the day after pack 1 ends), so changing the launch date is a
 * one-line edit. Each pack's own start date is derived here, never written in the file.
 * An invalid entry ends the schedule at that point (later packs are ignored, not shifted
 * onto the wrong dates); those days show "No Sudoku today".
 */
export function checkManifest(raw) {
  if (!raw || typeof raw !== 'object' || raw.schemaVersion !== MANIFEST_SCHEMA_VERSION || !Array.isArray(raw.packs)) return null;
  if (typeof raw.startDate !== 'string' || !isRealDate(raw.startDate)) return null;
  const packs = [];
  let t = Date.parse(raw.startDate + 'T00:00:00Z');
  for (const p of raw.packs.slice(0, 100)) {
    if (!p || typeof p.packId !== 'string' || typeof p.file !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,80}\.json$/.test(p.file)) break;
    if (!Number.isInteger(p.days) || p.days < 1 || p.days > 3660) break;
    packs.push({ packId: p.packId, file: p.file, startDate: new Date(t).toISOString().slice(0, 10), days: p.days });
    t += p.days * 86400000;
  }
  return { startDate: raw.startDate, packs };
}

function isRealDate(s) {
  if (!DATE_RE.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/**
 * The schedule: days are UTC calendar dates (the same rollover as the Dragon Finder daily),
 * so every player everywhere gets the same puzzles on the same date. dayIndex 1 = startDate.
 * Returns { pack, dayIndex } for the pack covering `date`, or null. Packs never overlap.
 */
export function scheduleFor(manifest, date) {
  if (!manifest || !DATE_RE.test(date)) return null;
  const t = Date.parse(date + 'T00:00:00Z');
  let best = null;
  for (const p of manifest.packs) {
    const day = Math.round((t - Date.parse(p.startDate + 'T00:00:00Z')) / 86400000) + 1;
    if (day >= 1 && day <= p.days && (!best || p.startDate > best.pack.startDate)) best = { pack: p, dayIndex: day };
  }
  return best;
}

/** Today's puzzles from a checked pack, easiest tier first. */
export function puzzlesForDay(checked, dayIndex) {
  if (!checked || !checked.ok) return [];
  return checked.puzzles.filter(p => p.dayIndex === dayIndex).sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier));
}

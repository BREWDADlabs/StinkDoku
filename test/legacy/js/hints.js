// Hints.
//
// A hint never reveals a dragon. It picks one cell that is NOT a dragon and not
// already marked, so the game can put an X there and say why. Pure and unit-tested.
//
// Marks: 0 empty, 1 X, 2 dragon (a dragon is only ever stored once it is correct).

export const MAX_HINTS = 3;

export const hintsLeft = used => Math.max(0, MAX_HINTS - (Number(used) || 0));

const R = {
  touch: 'Too close to a dragon!',
  row: 'This row already has its dragon.',
  col: 'This column already has its dragon.',
  color: 'This color already has its dragon.',
  stuckRow: 'Another color has to use this row, so no dragon fits here.',
  stuckCol: 'Another color has to use this column, so no dragon fits here.',
  none: 'No dragon can go here.',
};

/**
 * @param {{n:number, regions:number[], solution:number[], marks:number[]}} s
 * @returns {{index:number, kind:'touch'|'line'|'color'|'region'|'any', reason:string}|null}
 */
export function pickHint({ n, regions, solution, marks }) {
  const dragons = [];
  for (let i = 0; i < marks.length; i++) if (marks[i] === 2) dragons.push(i);
  const usedR = new Set(), usedC = new Set(), usedReg = new Set();
  for (const d of dragons) { usedR.add(Math.floor(d / n)); usedC.add(d % n); usedReg.add(regions[d]); }

  // Candidates: unmarked and certainly not a dragon, in reading order.
  const cands = [];
  for (let i = 0; i < n * n; i++) {
    if (marks[i] !== 0) continue;
    if (solution[Math.floor(i / n)] === i % n) continue;
    cands.push(i);
  }
  if (!cands.length) return null;
  const pick = (kind, index, reason) => ({ kind, index, reason });

  // (a) touching, including diagonally, a placed dragon
  for (const i of cands) {
    const r = Math.floor(i / n), c = i % n;
    if (dragons.some(d => Math.abs(Math.floor(d / n) - r) <= 1 && Math.abs((d % n) - c) <= 1)) return pick('touch', i, R.touch);
  }
  // (b) same row or column as a placed dragon
  for (const i of cands) {
    if (usedR.has(Math.floor(i / n))) return pick('line', i, R.row);
    if (usedC.has(i % n)) return pick('line', i, R.col);
  }
  // (c) same colored area as a placed dragon
  for (const i of cands) if (usedReg.has(regions[i])) return pick('color', i, R.color);

  // (d) a color that can only live in one row/column rules out the rest of that line.
  // Possible cells ignore the player's X marks (they may be wrong) and use only placed dragons.
  const possible = i => {
    const r = Math.floor(i / n), c = i % n;
    if (usedR.has(r) || usedC.has(c) || usedReg.has(regions[i])) return false;
    return !dragons.some(d => Math.abs(Math.floor(d / n) - r) <= 1 && Math.abs((d % n) - c) <= 1);
  };
  const rows = new Map(), cols = new Map();
  for (let i = 0; i < n * n; i++) {
    if (!possible(i)) continue;
    const g = regions[i];
    if (!rows.has(g)) { rows.set(g, new Set()); cols.set(g, new Set()); }
    rows.get(g).add(Math.floor(i / n)); cols.get(g).add(i % n);
  }
  for (const i of cands) {
    const r = Math.floor(i / n), c = i % n, g = regions[i];
    for (const [g2, rs] of rows) {
      if (g2 !== g && rs.size === 1 && rs.has(r)) return pick('region', i, R.stuckRow);
      const cs = cols.get(g2);
      if (g2 !== g && cs.size === 1 && cs.has(c)) return pick('region', i, R.stuckCol);
    }
  }
  return pick('any', cands[0], R.none);
}

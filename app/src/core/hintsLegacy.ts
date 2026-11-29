// The simple hint picker. Used only when the solver is stuck (boards that cannot
// be solved by logic): it picks one cell that is NOT a dragon and not marked, with a reason.
// Marks: 0 empty, 1 claw, 2 dragon.

export interface LegacyHint {
  index: number;
  kind: 'touch' | 'line' | 'color' | 'region' | 'any';
  reason: string;
}

export interface LegacyInput {
  n: number;
  regions: number[];
  solution: number[];
  marks: number[];
}

const R = {
  touch: 'Too close to a dragon!',
  row: 'This row already has its dragon.',
  col: 'This column already has its dragon.',
  color: 'This color already has its dragon.',
  stuckRow: 'Another color has to use this row, so no dragon fits here.',
  stuckCol: 'Another color has to use this column, so no dragon fits here.',
  none: 'No dragon can go here.',
};

interface Ctx extends LegacyInput {
  dragons: number[];
  usedR: Set<number>;
  usedC: Set<number>;
  usedReg: Set<number>;
  cands: number[];
}

const reg = (c: Ctx, i: number): number => c.regions[i] as number;

function context(s: LegacyInput): Ctx {
  const { n, regions, solution, marks } = s;
  const dragons: number[] = [];
  for (let i = 0; i < marks.length; i++) if (marks[i] === 2) dragons.push(i);
  const usedR = new Set<number>();
  const usedC = new Set<number>();
  const usedReg = new Set<number>();
  for (const d of dragons) {
    usedR.add(Math.floor(d / n));
    usedC.add(d % n);
    usedReg.add(regions[d] as number);
  }
  // Candidates: unmarked and certainly not a dragon, in reading order.
  const cands: number[] = [];
  for (let i = 0; i < n * n; i++) {
    if (marks[i] !== 0) continue;
    if (solution[Math.floor(i / n)] === i % n) continue;
    cands.push(i);
  }
  return { ...s, dragons, usedR, usedC, usedReg, cands };
}

const touchesDragon = (c: Ctx, i: number): boolean => {
  const r = Math.floor(i / c.n);
  const col = i % c.n;
  return c.dragons.some((d) => Math.abs(Math.floor(d / c.n) - r) <= 1 && Math.abs((d % c.n) - col) <= 1);
};

function tryLines(c: Ctx): LegacyHint | null {
  for (const i of c.cands) {
    if (c.usedR.has(Math.floor(i / c.n))) return { kind: 'line', index: i, reason: R.row };
    if (c.usedC.has(i % c.n)) return { kind: 'line', index: i, reason: R.col };
  }
  return null;
}

/** A colour that can only live in one row/column rules out the rest of that line. */
function tryConfined(c: Ctx): LegacyHint | null {
  const { n } = c;
  const possible = (i: number): boolean => {
    const r = Math.floor(i / n);
    const col = i % n;
    if (c.usedR.has(r) || c.usedC.has(col) || c.usedReg.has(reg(c, i))) return false;
    return !touchesDragon(c, i);
  };
  const rows = new Map<number, Set<number>>();
  const cols = new Map<number, Set<number>>();
  for (let i = 0; i < n * n; i++) {
    if (!possible(i)) continue;
    const g = reg(c, i);
    if (!rows.has(g)) {
      rows.set(g, new Set());
      cols.set(g, new Set());
    }
    rows.get(g)?.add(Math.floor(i / n));
    cols.get(g)?.add(i % n);
  }
  for (const i of c.cands) {
    const r = Math.floor(i / n);
    const col = i % n;
    const g = reg(c, i);
    for (const [g2, rs] of rows) {
      if (g2 !== g && rs.size === 1 && rs.has(r)) return { kind: 'region', index: i, reason: R.stuckRow };
      const cs = cols.get(g2);
      if (g2 !== g && cs?.size === 1 && cs.has(col)) return { kind: 'region', index: i, reason: R.stuckCol };
    }
  }
  return null;
}

export function legacyPickHint(s: LegacyInput): LegacyHint | null {
  const c = context(s);
  if (!c.cands.length) return null;
  const touch = c.cands.find((i) => touchesDragon(c, i));
  if (touch !== undefined) return { kind: 'touch', index: touch, reason: R.touch };
  const line = tryLines(c);
  if (line) return line;
  const color = c.cands.find((i) => c.usedReg.has(reg(c, i)));
  if (color !== undefined) return { kind: 'color', index: color, reason: R.color };
  return tryConfined(c) ?? { kind: 'any', index: c.cands[0] as number, reason: R.none };
}

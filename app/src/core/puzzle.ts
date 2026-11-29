// The puzzle engine (generator, solution counter, dates). Do not tidy, reorder or
// "optimise" any arithmetic: saved levels and daily boards depend on the exact output.
// Proven by test/fixtures/golden.json and by tools/make-parity-fixture.mjs.
import { hashString, rng, randIndex } from './rng';

/** A board. solution[row] = column of that row's dragon. regions[i] = colour of cell i (row-major). */
export interface Puzzle {
  n: number;
  regions: number[];
  solution: number[];
}

export interface SolutionCount {
  count: number;
  first: number[] | null;
}

/** Reads an array entry; the port keeps the original plain-JS semantics (indices are always in range). */
function at(list: readonly number[], index: number): number {
  return list[index] as number;
}

function shuffle(items: number[], r: () => number): number[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randIndex(r, i + 1);
    const tmp = at(items, i);
    items[i] = at(items, j);
    items[j] = tmp;
  }
  return items;
}

function findPermutation(n: number, random: () => number): number[] {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const p = shuffle(Array.from({ length: n }, (_, i) => i), random);
    if (p.every((v, i) => !i || Math.abs(v - at(p, i - 1)) > 1)) return p;
  }
  return n === 4 ? [1, 3, 0, 2] : [...Array(n)].map((_, i) => (i * 2 + 1) % n);
}

function neighborsOf(n: number, at: number): number[] {
  const row = Math.floor(at / n);
  const col = at % n;
  const out: number[] = [];
  if (row > 0) out.push(at - n);
  if (row + 1 < n) out.push(at + n);
  if (col > 0) out.push(at - 1);
  if (col + 1 < n) out.push(at + 1);
  return out;
}

function partition(n: number, p: number[], random: () => number, dominance: number): number[] {
  const regions: number[] = Array(n * n).fill(-1);
  const front = Array.from({ length: n }, () => new Set<number>());
  for (let r = 0; r < n; r++) regions[r * n + at(p, r)] = r;
  for (let r = 0; r < n; r++) {
    for (const nb of neighborsOf(n, r * n + at(p, r))) {
      if (at(regions, nb) < 0) front[r]?.add(nb);
    }
  }
  const weights = Array.from({ length: n }, () => 0.5 + random() * 1.5);
  weights[randIndex(random, n)] = dominance;
  for (let k = n; k < n * n; k++) {
    let total = 0;
    for (let r = 0; r < n; r++) if (front[r]?.size) total += at(weights, r);
    if (total === 0) break;
    let pick = random() * total;
    let selected = n - 1;
    for (let r = 0; r < n; r++) {
      if (front[r]?.size) {
        pick -= at(weights, r);
        if (pick <= 0) {
          selected = r;
          break;
        }
      }
    }
    const cand = [...(front[selected] ?? [])];
    const ix = at(cand, randIndex(random, cand.length));
    regions[ix] = selected;
    for (let r = 0; r < n; r++) front[r]?.delete(ix);
    for (const nb of neighborsOf(n, ix)) {
      if (at(regions, nb) < 0) front[selected]?.add(nb);
    }
  }
  return regions;
}

/** Counts solutions up to `limit`, returning the first one found. */
export function countSolutions(n: number, regions: number[], limit = 2): SolutionCount {
  let count = 0;
  let first: number[] | null = null;
  const path: number[] = [];
  function dfs(row: number, colMask: number, regMask: number, prev: number): void {
    if (count >= limit) return;
    if (row === n) {
      count++;
      if (!first) first = path.slice();
      return;
    }
    for (let col = 0; col < n; col++) {
      if (colMask & (1 << col)) continue;
      if (row > 0 && Math.abs(col - prev) <= 1) continue;
      const reg = at(regions, row * n + col);
      if (reg < 0 || regMask & (1 << reg)) continue;
      path[row] = col;
      dfs(row + 1, colMask | (1 << col), regMask | (1 << reg), col);
      if (count >= limit) return;
    }
  }
  dfs(0, 0, 0, -10);
  return { count, first };
}

/** Campaign board size by level: 5x5 1-25, 6x6 26-60, 7x7 61-105, 8x8 106-160, 9x9 161+ (cap). */
export function levelSize(level: number): number {
  if (level <= 25) return 5;
  if (level <= 60) return 6;
  if (level <= 105) return 7;
  if (level <= 160) return 8;
  return 9;
}

function balanceRegions(n: number, regions: number[], solution: number[], random: () => number): number[] {
  const counts: number[] = Array(n).fill(0);
  for (const a of regions) counts[a] = at(counts, a) + 1;
  const connectedAfter = (old: number, removed: number): boolean => {
    if (at(counts, old) <= 1) return false;
    const start = regions.findIndex((a, i) => a === old && i !== removed);
    if (start < 0) return false;
    const seen = new Set([start]);
    const queue = [start];
    for (let k = 0; k < queue.length; k++) {
      for (const j of neighborsOf(n, at(queue, k))) {
        if (j !== removed && at(regions, j) === old && !seen.has(j)) {
          seen.add(j);
          queue.push(j);
        }
      }
    }
    return seen.size === at(counts, old) - 1;
  };
  let moves = 0;
  let checks = 0;
  while (moves < n * n && checks < 1800) {
    const candidates: { i: number; old: number; next: number; gap: number; tie: number }[] = [];
    for (let i = 0; i < n * n; i++) {
      const old = at(regions, i);
      if (at(solution, Math.floor(i / n)) === i % n) continue;
      for (const j of neighborsOf(n, i)) {
        const next = at(regions, j);
        if (next === old || at(counts, old) <= at(counts, next) + 2) continue;
        candidates.push({ i, old, next, gap: at(counts, old) - at(counts, next), tie: random() });
      }
    }
    candidates.sort((a, b) => b.gap - a.gap || a.tie - b.tie);
    let changed = false;
    for (const candidate of candidates) {
      if (++checks > 1800) break;
      const { i, old, next } = candidate;
      if (!connectedAfter(old, i)) continue;
      regions[i] = next;
      if (countSolutions(n, regions).count === 1) {
        counts[old] = at(counts, old) - 1;
        counts[next] = at(counts, next) + 1;
        changed = true;
        moves++;
        break;
      }
      regions[i] = old;
    }
    if (!changed) break;
  }
  return regions;
}

/** Deterministic board for a size and seed. Output is frozen; see the file header. */
export function generate(n: number, seed: number): Puzzle {
  const random = rng(seed);
  const base = n <= 5 ? 1.7 : n === 6 ? 9 : n === 7 ? 11 : n === 8 ? 13 : 16;
  const maxAttempts = n >= 8 ? 400 : 600;
  for (let i = 0; i < maxAttempts; i++) {
    const p = findPermutation(n, random);
    const bias = i < maxAttempts * 0.6 ? base : i < maxAttempts * 0.85 ? base * 1.6 : Math.max(30, n * n * 0.8);
    const regions = partition(n, p, random, bias);
    const solved = countSolutions(n, regions);
    const first = solved.first;
    if (solved.count === 1 && first) {
      return { n, regions: balanceRegions(n, regions, first, random), solution: first };
    }
  }
  const p = findPermutation(n, random);
  const regions: number[] = Array(n * n).fill(0);
  for (let r = 1; r < n; r++) regions[r * n + at(p, r)] = r;
  return { n, regions: balanceRegions(n, regions, p, random), solution: p };
}

export function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

export { hashString };

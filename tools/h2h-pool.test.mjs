import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonical } from './build-h2h-pool.mjs';

// Runs the pool builder into a temporary folder (never src/shared) and returns the 8x8 pool it wrote.
const build = (count, threads) => {
  const out = mkdtempSync(join(tmpdir(), 'pool-'));
  execFileSync('node', ['tools/build-h2h-pool.mjs', '--size', '8', '--count', String(count), '--threads', String(threads), '--out', out], { stdio: 'pipe' });
  const text = readFileSync(join(out, 'h2hPool.js'), 'utf8');
  return JSON.parse(/export const POOL = (\{.*\});/.exec(text)[1])['8'];
};

describe('the board pool generator', () => {
  it('gives the same boards however many threads run, and extending only appends', () => {
    const one = build(60, 1);
    const three = build(60, 3);
    expect(three.data).toBe(one.data);
    const longer = build(90, 2);
    expect(longer.count).toBe(90);
    expect(longer.data.startsWith(one.data)).toBe(true);
  }, 120_000);

  it('treats a turned, flipped or renamed layout as the same board', () => {
    const n = 3;
    const layout = [0, 0, 1, 0, 2, 1, 2, 2, 1];
    const turned = [];
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) turned.push(layout[(n - 1 - c) * n + r]);
    const renamed = layout.map((a) => (a + 1) % 3);
    expect(canonical(turned, n)).toBe(canonical(layout, n));
    expect(canonical(renamed, n)).toBe(canonical(layout, n));
    expect(canonical([0, 1, 1, 0, 2, 2, 0, 2, 2], n)).not.toBe(canonical(layout, n));
  });
});

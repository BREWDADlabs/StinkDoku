import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { borderWidths, regionEdges } from './edges';
import { generate } from './puzzle';
import { hashString } from './rng';

// The reference function, read straight out of the legacy page (test/legacy/index.html), to compare with.
const html = readFileSync(resolve(process.cwd(), 'test/legacy/index.html'), 'utf8');
const source = html.slice(html.indexOf('function regionEdges'), html.indexOf('function place('));
const oldEdges = new Function(`${source}; return regionEdges;`)() as (i: number, n: number, r: number[]) => { bw: string; rc: string };

describe('regionEdges equals the legacy function', () => {
  it('borders and corner blocks agree on 60 generated boards', () => {
    for (let k = 0; k < 60; k++) {
      const p = generate(5 + (k % 5), hashString('edges-' + k));
      for (let i = 0; i < p.n * p.n; i++) {
        const e = regionEdges(i, p.n, p.regions);
        const o = oldEdges(i, p.n, p.regions);
        expect(borderWidths(e), `board ${k} cell ${i}`).toBe(o.bw);
        const corners = (['tl', 'tr', 'bl', 'br'] as const).filter((c) => e.corners[c]).map((c) => `<i class="rc ${c}"></i>`).join('');
        const oldCorners = ['tl', 'tr', 'bl', 'br'].map((c) => `<i class="rc ${c}"></i>`).filter((tag) => o.rc.includes(tag)).join('');
        expect(corners, `board ${k} cell ${i}`).toBe(oldCorners);
      }
    }
  });
});

describe('regionEdges by hand', () => {
  // 3x3: area 0 is the left column and the center; area 1 is the rest.
  const regions = [0, 1, 1, 0, 0, 1, 0, 1, 1];
  it('the outer edge of the board is always a border', () => {
    const e = regionEdges(0, 3, regions);
    expect(e).toMatchObject({ top: true, left: true, right: true, bottom: false });
  });
  it('a side between two cells of one area has no border', () => {
    expect(regionEdges(3, 3, regions)).toMatchObject({ top: false, bottom: false, left: true, right: false });
  });
  it('an inside corner gets a corner block', () => {
    // cell 4 (center): left and top neighbors are area 0 and 0 -> no border; the diagonal (0,0) is area 0 too, so no block.
    expect(regionEdges(4, 3, regions).corners.tl).toBe(false);
    // cell 4: top is area 1 (index 1), so a border; its bottom neighbor (7) is area 1 too.
    expect(regionEdges(4, 3, regions)).toMatchObject({ top: true, bottom: true });
    // cell 3: top (0) is area 0, right (4) is area 0, the diagonal top-right (1) is area 1: a corner block at tr.
    expect(regionEdges(3, 3, regions).corners.tr).toBe(true);
  });
  it('border widths use the --region token, never a pixel value', () => {
    expect(borderWidths(regionEdges(0, 3, regions))).toBe('var(--region) var(--region) 0px var(--region)');
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { puffClass } from './Meters';

describe('puff power motion', () => {
  it('a lost puff bursts once, a restored one inflates once, the rest stay still', () => {
    // 3 -> 2: the third cloud bursts.
    expect([0, 1, 2].map((i) => puffClass(i, 2, 3))).toEqual(['puff', 'puff', 'puff empty burst']);
    // 1 -> 3 (restart): the second and third inflate.
    expect([0, 1, 2].map((i) => puffClass(i, 3, 1))).toEqual(['puff', 'puff inflate', 'puff inflate']);
    // No change: no motion.
    expect([0, 1, 2].map((i) => puffClass(i, 2, 2))).toEqual(['puff', 'puff', 'puff empty']);
  });

  it('every puff and glow movement is off with reduced motion, and the Home glow pauses away, under a sheet and on touch', () => {
    const css = readFileSync(resolve(process.cwd(), 'app/src/game/motion.css'), 'utf8');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain("[data-motion='reduce']");
    expect(css).toMatch(/\[data-away\][^{]*\{ animation-play-state: paused; \}/);
    expect(css).toMatch(/body:has\(\.sheet-backdrop\)/);
    expect(css).toMatch(/\.screen-home\[data-touched\][^{]*\{ animation: none;/);
    for (const kf of ['glow-breathe', 'token-pop', 'puff-burst', 'puff-inflate', 'flame-light', 'tile-bounce']) expect(css).toContain(`@keyframes ${kf}`);
    // Only the glow loops.
    expect(css.match(/infinite/g)).toHaveLength(1);
  });
});

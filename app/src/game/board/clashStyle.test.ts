import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The ring around the dragon that makes a mistake wrong must be easy to see on the light squares: thick, in a warm red, with a
// light edge inside it, and never color alone (it is a double ring). It is a plain box-shadow, so it is still there with Reduce motion.
describe('the clash outline', () => {
  const css = readFileSync('app/src/game/board/board.css', 'utf8');
  const rule = css.split('\n').find((l) => l.startsWith('.tile.clash')) ?? '';
  it('is a thick red ring with a light inner edge', () => {
    expect(rule).not.toBe('');
    expect(rule).toContain('var(--badge)');
    const widths = [...rule.matchAll(/inset 0 0 0 (\d+)px/g)].map((m) => Number(m[1]));
    expect(widths[0], 'the red ring is at least 5 px').toBeGreaterThanOrEqual(5);
    expect(widths.length, 'a second ring gives the light edge').toBeGreaterThanOrEqual(2);
    expect(rule).not.toContain('var(--ink)');
  });
  it('does not depend on motion', () => {
    expect(css).not.toMatch(/\.tile\.clash[^{]*\{[^}]*animation/);
  });
});

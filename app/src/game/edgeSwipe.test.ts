import { describe, expect, it } from 'vitest';
import { EDGE_PX, isBackSwipe, swipeBackAllowed } from './edgeSwipe';

const from = { x: 4, y: 400 };

describe('swipe from the left edge', () => {
  it('goes back for a quick swipe to the right that starts at the edge', () => {
    expect(isBackSwipe(from, 200, 410)).toBe(true);
  });
  it('ignores a swipe that starts away from the edge', () => {
    expect(isBackSwipe({ ...from, x: EDGE_PX + 1 }, 300, 400)).toBe(false);
  });
  it('ignores a short move and a scroll (mostly up or down)', () => {
    expect(isBackSwipe(from, 40, 400)).toBe(false);
    expect(isBackSwipe(from, 200, 600)).toBe(false);
  });
});

describe('where the swipe may go back', () => {
  it('works from a lone screen that is not Home, and from any second screen', () => {
    expect(swipeBackAllowed(['daily'])).toBe(true);
    expect(swipeBackAllowed(['home', 'stats'])).toBe(true);
  });
  it('is off on Home alone and on the board screens', () => {
    expect(swipeBackAllowed(['home'])).toBe(false);
    expect(swipeBackAllowed(['home', 'play'])).toBe(false);
    expect(swipeBackAllowed(['play'])).toBe(false);
    expect(swipeBackAllowed(['home', 'h2h'])).toBe(false);
  });
});

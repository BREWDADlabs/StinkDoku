import { afterEach, describe, expect, it } from 'vitest';
import { homePaused } from './motion';

describe('homePaused (when the Home clips must not move)', () => {
  afterEach(() => {
    delete document.documentElement.dataset.still;
    delete document.documentElement.dataset.away;
  });

  it('is false on a Home someone is looking at and touching', () => {
    expect(homePaused()).toBe(false);
  });

  it('is true while nobody has touched the page for a while (html[data-still], brand/breath.ts), and false again after a touch', () => {
    document.documentElement.dataset.still = '1';
    expect(homePaused()).toBe(true);
    delete document.documentElement.dataset.still;
    expect(homePaused()).toBe(false);
  });

  it('is true while the app is in the background', () => {
    document.documentElement.dataset.away = '1';
    expect(homePaused()).toBe(true);
  });
});

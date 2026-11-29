import { afterEach, describe, expect, it } from 'vitest';
import { watchAway } from './away';

const setHidden = (hidden: boolean): void => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('watchAway', () => {
  afterEach(() => setHidden(false));

  it('marks the page while the app is hidden, and clears the mark when it comes back', () => {
    const root = document.createElement('div');
    const stop = watchAway(root);
    expect(root.dataset.away).toBeUndefined();
    setHidden(true);
    expect(root.dataset.away).toBe('1');
    setHidden(false);
    expect(root.dataset.away).toBeUndefined();
    stop();
    setHidden(true);
    expect(root.dataset.away).toBeUndefined();
  });
});

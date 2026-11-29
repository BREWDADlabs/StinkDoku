import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_BREATH_MS, watchBreath } from './breath';

describe('watchBreath', () => {
  let root: HTMLElement;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement('div');
    stop = watchBreath(root, window);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('is eight seconds', () => {
    expect(IDLE_BREATH_MS).toBe(8000);
  });

  it('the dragons breathe at first, and keep still after IDLE_BREATH_MS without a touch', () => {
    expect(root.dataset.still).toBeUndefined();
    vi.advanceTimersByTime(IDLE_BREATH_MS - 10);
    expect(root.dataset.still).toBeUndefined();
    vi.advanceTimersByTime(20);
    expect(root.dataset.still).toBe('1');
  });

  it.each(['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel'])('a %s starts the breathing again, and the delay starts over', (type) => {
    vi.advanceTimersByTime(IDLE_BREATH_MS + 10);
    expect(root.dataset.still).toBe('1');
    window.dispatchEvent(new Event(type));
    expect(root.dataset.still).toBeUndefined();
    vi.advanceTimersByTime(IDLE_BREATH_MS - 10);
    expect(root.dataset.still).toBeUndefined();
    vi.advanceTimersByTime(20);
    expect(root.dataset.still).toBe('1');
  });

  it('a touch part-way through the delay starts it over', () => {
    vi.advanceTimersByTime(IDLE_BREATH_MS - 1000);
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(IDLE_BREATH_MS - 10);
    expect(root.dataset.still).toBeUndefined();
    vi.advanceTimersByTime(20);
    expect(root.dataset.still).toBe('1');
  });

  it('stops watching', () => {
    stop();
    vi.advanceTimersByTime(IDLE_BREATH_MS * 2);
    expect(root.dataset.still).toBeUndefined();
    root.dataset.still = '1';
    window.dispatchEvent(new Event('pointerdown'));
    expect(root.dataset.still).toBe('1');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLIP_MS, STAGGER_TOTAL_MS } from '../../platform/scenes';
import { HOLD_MS, createRevealController } from './reveal';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const seeded = (): (() => number) => {
  let a = 7;
  return () => {
    a = (a * 16807) % 2147483647;
    return a / 2147483647;
  };
};

describe('the flip', () => {
  it('starts flipping, shows the whole picture when the last tile lands, then continues by itself after the hold', () => {
    const onShown = vi.fn();
    const onContinue = vi.fn();
    const c = createRevealController({ n: 6, reducedMotion: false, random: seeded(), onShown, onContinue });
    expect(c.phase.value).toBe('flip');
    expect(c.plan.value.order).toHaveLength(36);
    vi.advanceTimersByTime(STAGGER_TOTAL_MS + FLIP_MS + 41);
    expect(c.phase.value).toBe('shown');
    expect(onShown).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HOLD_MS - 10);
    expect(onContinue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(c.phase.value).toBe('closed');
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('every flip is a fresh shuffled order', () => {
    const a = createRevealController({ n: 7, reducedMotion: false });
    const b = createRevealController({ n: 7, reducedMotion: false });
    expect(a.plan.value.order).not.toEqual(b.plan.value.order);
    a.destroy();
    b.destroy();
  });

  it('Skip shows the picture at once', () => {
    const c = createRevealController({ n: 5, reducedMotion: false });
    c.skip();
    expect(c.phase.value).toBe('shown');
  });

  it('Replay flips again from the shown picture; Continue ends it', () => {
    const onContinue = vi.fn();
    const c = createRevealController({ n: 5, reducedMotion: false, onContinue });
    c.skip();
    const run = c.run.value;
    c.replay();
    expect(c.phase.value).toBe('flip');
    expect(c.run.value).toBe(run + 1);
    c.skip();
    c.proceed();
    expect(c.phase.value).toBe('closed');
    expect(onContinue).toHaveBeenCalledTimes(1);
    c.proceed();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});

describe('reduced motion and the ceremony', () => {
  it('under reduced motion the picture appears whole with no flip, and Replay does nothing', () => {
    const c = createRevealController({ n: 5, reducedMotion: true });
    expect(c.phase.value).toBe('shown');
    c.replay();
    expect(c.phase.value).toBe('shown');
  });

  it('with deferFlip it waits for the kick, which starts the flip with that tile first', () => {
    const c = createRevealController({ n: 5, reducedMotion: false, deferFlip: true });
    expect(c.phase.value).toBe('wait');
    c.begin(13);
    expect(c.phase.value).toBe('flip');
    expect(c.plan.value.order[0]).toBe(13);
    expect(c.plan.value.delays[13]).toBe(0);
  });

  it('Skip while waiting starts the flip normally', () => {
    const c = createRevealController({ n: 5, reducedMotion: false, deferFlip: true });
    c.skip();
    expect(c.phase.value).toBe('flip');
  });

  it('destroy stops everything: nothing continues afterwards', () => {
    const onContinue = vi.fn();
    const c = createRevealController({ n: 5, reducedMotion: false, onContinue });
    c.destroy();
    vi.advanceTimersByTime(20_000);
    expect(onContinue).not.toHaveBeenCalled();
    expect(c.phase.value).toBe('closed');
  });
});

import { describe, expect, it } from 'vitest';
import { BLINK_MAX_MS, BLINK_MIN_MS, blinkDelay, startBlinking } from './animBlink';

describe('blinkDelay', () => {
  it('is 4 to 9 s, from the shortest to the longest the random source can give', () => {
    expect(blinkDelay(() => 0)).toBe(BLINK_MIN_MS);
    expect(blinkDelay(() => 0.999999999)).toBeLessThanOrEqual(BLINK_MAX_MS);
    expect(blinkDelay(() => 1)).toBeLessThanOrEqual(BLINK_MAX_MS);
    expect(blinkDelay(() => -3)).toBe(BLINK_MIN_MS);
    expect(blinkDelay(() => 0.5)).toBe(6500);
  });
  it('has random jitter: different random values give different waits, all inside the range', () => {
    const waits = new Set([0.1, 0.33, 0.6, 0.9].map((r) => blinkDelay(() => r)));
    expect(waits.size).toBe(4);
    for (const w of waits) {
      expect(w).toBeGreaterThanOrEqual(4000);
      expect(w).toBeLessThanOrEqual(9000);
    }
  });
});

/** A manual clock: timers run only when the test advances it. */
function harness(over: { allowed?: () => boolean; random?: () => number } = {}) {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const log: string[] = [];
  const stop = startBlinking({
    prepare: () => void log.push(`prepare@${now}`),
    allowed: over.allowed ?? (() => true),
    durationMs: () => 300,
    set: (on) => void log.push(`${on ? 'blink' : 'rest'}@${now}`),
    random: over.random ?? (() => 0),
    setTimer: (fn, ms) => {
      timers.set(nextId, { at: now + ms, fn });
      return nextId++;
    },
    clearTimer: (id) => void timers.delete(id as number),
  });
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  return { log, advance, stop, pending: () => timers.size };
}

describe('startBlinking', () => {
  it('asks for the sheet, waits, blinks once for its duration, then waits again', () => {
    const h = harness();
    expect(h.log).toEqual(['prepare@0']);
    h.advance(3999);
    expect(h.log).toEqual(['prepare@0']);
    h.advance(1);
    expect(h.log).toEqual(['prepare@0', 'blink@4000']);
    h.advance(300);
    expect(h.log.slice(2)).toEqual(['rest@4300', 'prepare@4300']);
    h.advance(4000);
    expect(h.log.slice(-1)).toEqual(['blink@8300']);
  });

  it('skips a blink that comes due while it is not allowed (background, Reduce motion, sheet not ready) and waits again', () => {
    let ok = false;
    const h = harness({ allowed: () => ok });
    h.advance(4000);
    expect(h.log).not.toContain('blink@4000');
    expect(h.pending()).toBe(1); // the next wait is already running
    ok = true;
    h.advance(4000);
    expect(h.log).toContain('blink@8000');
  });

  it('never queues blinks: a long pause gives one blink at most per wait', () => {
    let ok = false;
    const h = harness({ allowed: () => ok });
    h.advance(60000);
    expect(h.log.filter((l) => l.startsWith('blink'))).toEqual([]);
    ok = true;
    h.advance(4000);
    expect(h.log.filter((l) => l.startsWith('blink'))).toHaveLength(1);
  });

  it('stops for good: no timer left, the dragon is put back to rest', () => {
    const h = harness();
    h.advance(4100); // mid-blink
    h.stop();
    expect(h.log.slice(-1)).toEqual(['rest@4100']);
    expect(h.pending()).toBe(0);
    h.advance(60000);
    expect(h.log.filter((l) => l.startsWith('blink'))).toHaveLength(1);
  });
});

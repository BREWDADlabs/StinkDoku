// The game timer service: ticks every 250 ms while it is running and reports the time passed.
// It is started and stopped by the store (never running while paused, hidden or finished), so a
// paused game has no timer. A tick never reports more than MAX_DELTA_MS, so a stalled page does not
// add a huge jump to the clock.
export const TICK_MS = 250;
export const MAX_DELTA_MS = 2000;

export interface Clock {
  start(): void;
  stop(): void;
  running(): boolean;
}

export function createClock(o: { now: () => number; onTick: (deltaMs: number) => void; tickMs?: number }): Clock {
  let id: ReturnType<typeof setInterval> | null = null;
  let last = 0;
  return {
    start() {
      if (id !== null) return;
      last = o.now();
      id = setInterval(() => {
        const t = o.now();
        const delta = Math.min(Math.max(0, t - last), MAX_DELTA_MS);
        last = t;
        o.onTick(delta);
      }, o.tickMs ?? TICK_MS);
    },
    stop() {
      if (id !== null) clearInterval(id);
      id = null;
    },
    running: () => id !== null,
  };
}

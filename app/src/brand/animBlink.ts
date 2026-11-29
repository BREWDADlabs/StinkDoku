// The resting dragon's occasional blink (the `blink` clip: eyelids only). A pure scheduler with injected timers, so it is
// tested without a browser; Dragon.tsx runs one per resting dragon that has the clip. Dragons without the clip never start one.
export const BLINK_MIN_MS = 4000;
export const BLINK_MAX_MS = 9000;

/** Wait before the next blink: 4 to 9 s, with random jitter so a board of dragons does not blink in step. */
export function blinkDelay(random: () => number = Math.random): number {
  const r = Math.min(0.999999, Math.max(0, random()));
  return BLINK_MIN_MS + Math.floor(r * (BLINK_MAX_MS - BLINK_MIN_MS + 1));
}

export interface BlinkOptions {
  /** Starts loading the lazy sheet (called whenever a wait begins). */
  prepare(): void;
  /** True when a blink may start now: the sheet is decoded, the app is in the foreground and motion is allowed. */
  allowed(): boolean;
  /** How long one blink shows (clip length plus its fade-out), ms. */
  durationMs(): number;
  /** Switches the dragon into (true) or out of (false) its blink. */
  set(on: boolean): void;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

/**
 * Blinks now and then until the returned stop function is called. A blink that comes due while the app is in the
 * background, motion is reduced or the sheet is not ready is skipped (and the next wait begins), never queued.
 */
export function startBlinking(o: BlinkOptions): () => void {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let stopped = false;
  const wait = (): void => {
    if (stopped) return;
    o.prepare();
    timer = setTimer(fire, blinkDelay(o.random));
  };
  function fire(): void {
    if (stopped) return;
    if (!o.allowed()) return wait();
    o.set(true);
    timer = setTimer(() => {
      o.set(false);
      wait();
    }, o.durationMs());
  }
  wait();
  return () => {
    stopped = true;
    if (timer !== null) clearTimer(timer);
    o.set(false);
  };
}

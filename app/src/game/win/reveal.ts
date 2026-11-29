// The picture reveal state machine. After a win the board's tiles flip, in a freshly shuffled staggered order, to
// slices of ONE picture. Phases:
//   wait   (ceremony only) the flip has not started; the landing of the win dragon starts it with that tile first
//   flip   the tiles are turning
//   shown  the whole picture is up; it holds, then continues by itself
//   closed done
// Skip shows the picture at once; Replay flips again; Continue (or the hold running out) hands control back.
// Under reduced motion there are no flips: the picture appears whole.
import { signal, type Signal } from '@preact/signals';
import { planReveal, revealDuration, staggerDelays } from '../../platform/scenes';

export const HOLD_MS = 2800; // how long the full picture stays before it continues by itself

export type RevealPhase = 'wait' | 'flip' | 'shown' | 'closed';

export interface RevealPlan {
  order: number[];
  delays: number[];
  duration: number;
}

export interface RevealOptions {
  /** Board size (n x n tiles). */
  n: number;
  reducedMotion: boolean;
  random?: () => number;
  /** Ceremony mode: wait for begin() before flipping. */
  deferFlip?: boolean;
  onShown?: () => void;
  onContinue?: () => void;
}

export interface RevealController {
  phase: Signal<RevealPhase>;
  plan: Signal<RevealPlan>;
  /** Counts up on every flip start so the layer can restart its animation. */
  run: Signal<number>;
  begin(first?: number): void;
  skip(): void;
  replay(): void;
  proceed(): void;
  destroy(): void;
}

/** Timers that can all be canceled together. */
function createTimers(): { clear(): void; later(fn: () => void, ms: number): void } {
  let timers: ReturnType<typeof setTimeout>[] = [];
  return {
    clear() {
      timers.forEach(clearTimeout);
      timers = [];
    },
    later(fn, ms) {
      timers.push(setTimeout(fn, ms));
    },
  };
}

export function createRevealController(o: RevealOptions): RevealController {
  const phase = signal<RevealPhase>('flip');
  const plan = signal<RevealPlan>({ order: [], delays: [], duration: 0 });
  const run = signal(0);
  const { clear, later } = createTimers();
  function proceed(): void {
    if (phase.value === 'closed') return;
    clear();
    phase.value = 'closed';
    o.onContinue?.();
  }
  function shown(): void {
    clear();
    phase.value = 'shown';
    o.onShown?.();
    later(proceed, HOLD_MS);
  }
  function startFlip(first?: number): void {
    clear();
    let next = planReveal(o.n, o.random);
    if (first !== undefined) {
      const order = [first, ...next.order.filter((k) => k !== first)];
      next = { order, delays: staggerDelays(order), duration: revealDuration(order) };
    }
    plan.value = next;
    run.value += 1;
    phase.value = 'flip';
    if (o.reducedMotion) {
      shown();
      return;
    }
    later(shown, next.duration + 40);
  }
  // With reduced motion there is no ceremony to wait for, so the picture is shown at once even when deferFlip is asked.
  if (o.deferFlip && !o.reducedMotion) phase.value = 'wait';
  else startFlip();
  return {
    phase,
    plan,
    run,
    begin: (first) => {
      if (phase.value === 'wait') startFlip(first);
    },
    skip() {
      if (phase.value === 'wait') startFlip();
      else if (phase.value === 'flip') shown();
    },
    replay() {
      if (phase.value === 'shown' && !o.reducedMotion) startFlip();
    },
    proceed,
    destroy() {
      clear();
      phase.value = 'closed';
    },
  };
}

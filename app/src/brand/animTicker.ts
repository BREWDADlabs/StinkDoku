// The one frame loop every frame-driven clip shares (see anim.ts). Idle and sleeping dragons do not use it: CSS moves them.
export interface Ticker {
  subscribe(fn: (t: number) => void): () => void;
  wake(): void;
  stop(): void;
  state(): { ticking: boolean; subscribers: number };
}

/** One shared frame loop: it asks for frames only while someone listens, the tab is visible and motion is allowed. */
export function createTicker(o: {
  reduced: () => boolean;
  hidden: () => boolean;
  now: () => number;
  requestFrame: (cb: () => void) => number;
  cancelFrame: (id: number) => void;
}): Ticker {
  const listeners = new Set<(t: number) => void>();
  let raf = 0;
  const idle = (): boolean => o.reduced() || o.hidden() || listeners.size === 0;
  function tick(): void {
    raf = 0;
    if (idle()) return; // nothing to move: stop asking for frames
    const t = o.now();
    for (const fn of [...listeners]) fn(t);
    raf = o.requestFrame(tick);
  }
  const wake = (): void => {
    if (!raf && !idle()) raf = o.requestFrame(tick);
  };
  return {
    subscribe(fn) {
      listeners.add(fn);
      wake();
      return () => {
        listeners.delete(fn);
      };
    },
    wake,
    stop() {
      if (raf) o.cancelFrame(raf);
      raf = 0;
      listeners.clear();
    },
    state: () => ({ ticking: raf !== 0, subscribers: listeners.size }),
  };
}

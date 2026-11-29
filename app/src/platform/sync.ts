// Progress-sync scheduler. Pure timing logic: no network, no DOM.
// The game passes in `run` (one sync round trip, which throws when it fails) and `canRun` (has an identity, is online).
//   request()  a change happened: sync soon (calls close together become one sync)
//   now()      sync immediately; resolves when that sync, and any follow-up, is done
//   idle()     resolves when nothing is running
//   cancel()   drop a waiting sync or retry (a sync already running still finishes)
// Guarantees: one sync at a time; a change made while a sync runs is sent right after it; a failed sync is
// retried, waiting longer each time, instead of being forgotten.
export const SYNC_DEBOUNCE_MS = 1200;
export const SYNC_RETRY_MS: readonly number[] = [5000, 15000, 60000, 300000];

export interface SyncerOptions {
  run: () => Promise<unknown>;
  canRun?: () => boolean;
  debounceMs?: number;
  retryMs?: readonly number[];
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

export interface Syncer {
  request(): void;
  now(): Promise<boolean>;
  idle(): Promise<void>;
  cancel(): void;
  readonly waiting: boolean;
  readonly running: boolean;
}

/** One waiting timer that can be replaced or cleared. */
function createWaiter(o: SyncerOptions): { set(ms: number, fn: () => void): void; clear(): void; active(): boolean } {
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  const clear = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  return {
    set(ms, fn) {
      clear();
      timer = setTimer(() => {
        timer = null;
        fn();
      }, ms);
    },
    clear,
    active: () => timer !== null,
  };
}

export function createSyncer(o: SyncerOptions): Syncer {
  const { run, canRun = () => true, debounceMs = SYNC_DEBOUNCE_MS, retryMs = SYNC_RETRY_MS } = o;
  const waiter = createWaiter(o);
  let running: Promise<boolean> | null = null;
  let again = false;
  let failures = 0;

  const later = (ms: number): void => waiter.set(ms, () => void now());

  async function loop(): Promise<boolean> {
    do {
      again = false;
      if (!canRun()) {
        failures = 0;
        return false;
      }
      try {
        await run();
        failures = 0;
      } catch {
        failures += 1;
        if (!again) {
          later(retryMs[Math.min(failures, retryMs.length) - 1] as number);
          return false;
        }
      }
    } while (again);
    return true;
  }

  function now(): Promise<boolean> {
    waiter.clear();
    if (running) {
      again = true;
      return running;
    }
    running = loop().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    request() {
      later(debounceMs);
    },
    now,
    idle: () => (running ? running.then(() => undefined, () => undefined) : Promise.resolve()),
    cancel() {
      waiter.clear();
      again = false;
    },
    get waiting() {
      return waiter.active();
    },
    get running() {
      return running !== null;
    },
  };
}

// Progress-sync scheduler.
//
// Pure timing logic, no network and no DOM: the game passes in `run` (one sync round
// trip, which throws when it fails) and `canRun` (has an identity and is online).
//
//   request()  a change happened: sync soon (calls close together become one sync)
//   now()      sync immediately; resolves when that sync, and any follow-up, is done
//   idle()     resolves when nothing is running
//   cancel()   drop a waiting sync or retry (a sync already running still finishes)
//
// What it guarantees:
//   * one sync at a time;
//   * a change made while a sync is running is sent right after it (it used to be
//     dropped until the next win or setting change);
//   * a failed sync is retried, waiting longer each time, instead of being forgotten.

export const SYNC_DEBOUNCE_MS = 1200;
export const SYNC_RETRY_MS = [5000, 15000, 60000, 300000];

export function createSyncer({
  run,
  canRun = () => true,
  debounceMs = SYNC_DEBOUNCE_MS,
  retryMs = SYNC_RETRY_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let timer = null;
  let running = null;
  let again = false;
  let failures = 0;

  function clearWaiting() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function later(ms) {
    clearWaiting();
    timer = setTimer(() => { timer = null; now(); }, ms);
  }

  async function loop() {
    do {
      again = false;
      if (!canRun()) { failures = 0; return false; }
      try {
        await run();
        failures = 0;
      } catch {
        failures += 1;
        if (!again) {
          later(retryMs[Math.min(failures, retryMs.length) - 1]);
          return false;
        }
      }
    } while (again);
    return true;
  }

  function now() {
    clearWaiting();
    if (running) { again = true; return running; }
    running = loop().finally(() => { running = null; });
    return running;
  }

  return {
    request() { later(debounceMs); },
    now,
    idle() { return running ? running.then(() => {}, () => {}) : Promise.resolve(); },
    cancel() { clearWaiting(); again = false; },
    get waiting() { return timer !== null; },
    get running() { return running !== null; },
  };
}

import { describe, it, expect, vi, afterEach } from 'vitest';
import { createSyncer, SYNC_RETRY_MS } from './sync';

afterEach(() => vi.useRealTimers());

function deferred() {
  let resolve: (v?: unknown) => void = () => undefined;
  let reject: (e?: unknown) => void = () => undefined;
  const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('progress sync scheduler', () => {
  it('turns several requests close together into one sync', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {});
    const syncer = createSyncer({ run });
    syncer.request(); syncer.request(); syncer.request();
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1300);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('progress sync scheduler, ordering and retries', () => {
  it('runs one sync at a time and sends a change made during a sync right after it', async () => {
    const first = deferred();
    const run = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    const syncer = createSyncer({ run });
    const a = syncer.now();
    const b = syncer.now(); // the player won a level while the first sync was in flight
    expect(run).toHaveBeenCalledTimes(1);
    first.resolve();
    await Promise.all([a, b]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('retries a failed sync, waiting longer each time, and stops once one works', async () => {
    vi.useFakeTimers();
    const run = vi.fn().mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined);
    const syncer = createSyncer({ run });
    await syncer.now();
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync((SYNC_RETRY_MS[0] as number) - 1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync((SYNC_RETRY_MS[1] as number));
    expect(run).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(run).toHaveBeenCalledTimes(3);
    expect(syncer.waiting).toBe(false);
  });

  it('does nothing, and schedules no retry, without an identity or a connection', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {});
    const syncer = createSyncer({ run, canRun: () => false });
    await syncer.now();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(run).not.toHaveBeenCalled();
  });

  it('cancel() drops a waiting sync, and idle() waits for a running one', async () => {
    vi.useFakeTimers();
    const gate = deferred();
    const run = vi.fn(() => gate.promise);
    const syncer = createSyncer({ run });
    syncer.request();
    syncer.cancel();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).not.toHaveBeenCalled();
    syncer.now();
    let idle = false;
    syncer.idle().then(() => { idle = true; });
    await vi.advanceTimersByTimeAsync(10);
    expect(idle).toBe(false);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(idle).toBe(true);
  });
});

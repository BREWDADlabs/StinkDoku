import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKOFF_MS, createLiveClient, LONG_WAIT_MS, MAX_FAILURES_PER_HOUR, type LiveClient } from './liveClient';
import { fakeLive, type FakeLive } from './liveKit';

let live: FakeLive;
let client: LiveClient;
const tick = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  live = fakeLive();
  client = createLiveClient(live.deps, live.handlers);
});
afterEach(() => {
  client.stop();
  vi.useRealTimers();
});

async function connected(): Promise<void> {
  client.start();
  await tick(0);
  live.last().accept();
  live.last().hello();
}

/** Refuses the current attempt and returns how long the client then waits before it asks for the next ticket. */
async function refuseAndMeasure(): Promise<number> {
  const before = live.tickets;
  live.last().drop(1006);
  let waited = 0;
  while (live.tickets === before && waited < 400_000) {
    await tick(250);
    waited += 250;
  }
  return waited;
}

describe('a refused socket (back-off)', () => {
  it('waits 1 s doubling to 30 s, then 5 minutes', async () => {
    client.start();
    await tick(0);
    const waits: number[] = [];
    for (let i = 0; i < 8; i += 1) waits.push(await refuseAndMeasure());
    expect(BACKOFF_MS).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000]);
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, LONG_WAIT_MS, LONG_WAIT_MS]);
  });

  it('the waits are jittered: never longer than the step and never under half of it', async () => {
    live.random = 0.999;
    client.start();
    await tick(0);
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) waits.push(await refuseAndMeasure());
    waits.forEach((w, i) => {
      expect(w).toBeLessThan(BACKOFF_MS[i] as number);
      expect(w).toBeGreaterThanOrEqual((BACKOFF_MS[i] as number) / 2);
    });
  });

  it('a connection that got its hello starts the waits from 1 s again', async () => {
    client.start();
    await tick(0);
    await refuseAndMeasure();
    await refuseAndMeasure();
    live.last().accept();
    live.last().hello();
    expect(await refuseAndMeasure()).toBe(1000);
  });
});

describe('giving up', () => {
  it('stops after 20 failures in an hour and uses no timer after that', async () => {
    client.start();
    await tick(0);
    // Failures spread over less than an hour: the app coming back to the foreground retries at once each time.
    for (let i = 0; i < MAX_FAILURES_PER_HOUR - 1; i += 1) {
      live.last().drop(1006);
      live.pause();
      await tick(60_000);
      live.resume();
      await tick(0);
    }
    expect(client.status()).toBe('connecting');
    live.last().drop(1006);
    expect(client.status()).toBe('stopped');
    expect(vi.getTimerCount()).toBe(0);
    const asked = live.tickets;
    await tick(3_600_000);
    expect(live.tickets).toBe(asked);
  });

  it('a ticket route that fails counts as a failure and is retried with the same waits', async () => {
    live.answer = { throws: { code: 'network', status: 0 } };
    client.start();
    await tick(0);
    expect(client.status()).toBe('waiting');
    await tick(1000);
    expect(live.tickets).toBe(2);
    await tick(2000);
    expect(live.tickets).toBe(3);
    expect(live.sockets).toHaveLength(0);
  });
});

describe('closes the hub decides', () => {
  it('4001 fetches one fresh ticket and tries once; a second refusal stops for good', async () => {
    await connected();
    live.last().drop(4001);
    await tick(0);
    expect(live.tickets).toBe(2);
    live.last().drop(4001);
    expect(client.status()).toBe('stopped');
    await tick(3_600_000);
    live.resume();
    live.online();
    await tick(3_600_000);
    expect(live.tickets).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('4001 then a refused handshake (the 401 of a deleted device) also stops', async () => {
    await connected();
    live.last().drop(4001);
    await tick(0);
    live.last().drop(1006);
    expect(client.status()).toBe('stopped');
    await tick(600_000);
    expect(live.tickets).toBe(2);
  });

  it('4001 then a ticket route that says 401 stops without opening a socket', async () => {
    await connected();
    live.answer = { throws: { code: 'bad_auth', status: 401 } };
    live.last().drop(4001);
    await tick(600_000);
    expect(live.tickets).toBe(2);
    expect(live.sockets).toHaveLength(1);
    expect(client.status()).toBe('stopped');
  });
});

describe('other closes the hub decides', () => {
  it('a banned player (403 from the ticket route) is never retried', async () => {
    live.answer = { throws: { code: 'banned', status: 403 } };
    client.start();
    await tick(3_600_000);
    expect(live.tickets).toBe(1);
    expect(client.status()).toBe('stopped');
  });

  it('a reconnect frame gets a fresh ticket and connects at once', async () => {
    await connected();
    live.last().serve({ type: 'reconnect' });
    await tick(0);
    expect(live.tickets).toBe(2);
    expect(live.sockets).toHaveLength(2);
    live.sockets[0]?.drop(4003); // the old socket's close arrives late and is ignored
    expect(client.status()).toBe('connecting');
    expect(live.frames.map((f) => f.type)).toEqual(['hello']);
  });

  it('close 4003 without the frame also reconnects at once, and 4008 reconnects after the normal wait', async () => {
    await connected();
    live.last().drop(4003);
    await tick(0);
    expect(live.tickets).toBe(2);
    live.last().accept();
    live.last().hello();
    live.last().drop(4008);
    expect(client.status()).toBe('waiting');
    await tick(1000);
    expect(live.tickets).toBe(3);
  });
});

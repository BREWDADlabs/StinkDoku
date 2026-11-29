import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKGROUND_CLOSE_MS, createLiveClient, type LiveClient } from './liveClient';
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

async function connected(hello: Record<string, unknown> = {}): Promise<void> {
  client.start();
  await tick(0);
  live.last().accept();
  live.last().hello(hello);
}

describe('the app in the background', () => {
  it('a background shorter than 20 seconds keeps the same socket, and sends nothing meanwhile', async () => {
    await connected({ renewS: 30 });
    await tick(24_000); // the next ping and renew would be due inside the background
    live.pause();
    await tick(19_999);
    expect(live.last().closedWith).toBeNull();
    expect(live.last().sent).toEqual([]);
    expect(live.tickets).toBe(1);
    expect(vi.getTimerCount()).toBe(1); // only the 20-second close itself
    live.resume();
    expect(live.sockets).toHaveLength(1);
    expect(client.status()).toBe('open');
    expect(live.last().sent).toEqual(['ping', '{"type":"renew"}']); // both were owed
    await tick(25_000);
    expect(live.last().sent.filter((s) => s === 'ping')).toHaveLength(2);
  });

  it('closes after 20 seconds in the background, then runs no timer and makes no request', async () => {
    await connected();
    live.pause();
    await tick(BACKGROUND_CLOSE_MS);
    expect(live.last().closedWith).toBe(1000);
    expect(client.status()).toBe('paused');
    expect(vi.getTimerCount()).toBe(0);
    live.online();
    await tick(3_600_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(live.tickets).toBe(1);
    expect(live.sockets).toHaveLength(1);
  });

  it('reopens on the return to the foreground with a fresh ticket', async () => {
    await connected();
    live.pause();
    await tick(60_000);
    live.resume();
    await tick(0);
    expect(live.tickets).toBe(2);
    expect(live.last().ticket).toBe('live1.t2');
    live.last().accept();
    expect(client.status()).toBe('open');
  });
});

describe('away for longer, or with the socket already down', () => {
  it('a phone that froze the page: a return after 20 seconds reconnects even though the close never ran', async () => {
    await connected();
    live.pause();
    vi.setSystemTime(Date.now() + 90_000); // the clock moved, no timer ran
    live.resume();
    await tick(0);
    expect(live.sockets[0]?.closedWith).not.toBeNull();
    expect(live.sockets).toHaveLength(2);
    expect(live.tickets).toBe(2);
  });

  it('a socket that was down when the app went away is not retried until the app is back', async () => {
    await connected();
    live.last().drop(1006);
    expect(client.status()).toBe('waiting');
    live.pause();
    expect(vi.getTimerCount()).toBe(0);
    await tick(3_600_000);
    expect(live.tickets).toBe(1);
    live.resume();
    await tick(0);
    expect(live.tickets).toBe(2);
  });

  it('a ticket that arrives after the app went to the background opens nothing', async () => {
    client.start();
    live.pause();
    await tick(3_600_000);
    expect(live.tickets).toBe(1); // the one request already on its way
    expect(live.sockets).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a socket that drops during the 20 seconds is left closed until the app is back', async () => {
    await connected();
    live.pause();
    await tick(5000);
    live.last().drop(1006);
    expect(vi.getTimerCount()).toBe(0);
    await tick(600_000);
    expect(live.tickets).toBe(1);
    live.resume();
    await tick(0);
    expect(live.tickets).toBe(2);
  });
});

describe('the network going away and coming back', () => {
  it('reconnects with a fresh ticket when the browser says it is online again', async () => {
    await connected();
    live.last().drop(1006);
    expect(client.status()).toBe('waiting'); // for the 1-second retry
    live.online();
    await tick(0);
    expect(live.tickets).toBe(2);
    expect(live.last().ticket).toBe('live1.t2');
    live.last().accept();
    live.last().hello();
    expect(client.status()).toBe('open');
    await tick(5000);
    expect(live.tickets).toBe(2); // the retry that was waiting is gone
  });

  it('an online event with a healthy socket changes nothing', async () => {
    await connected();
    live.online();
    await tick(0);
    expect(live.tickets).toBe(1);
    expect(live.sockets).toHaveLength(1);
  });
});

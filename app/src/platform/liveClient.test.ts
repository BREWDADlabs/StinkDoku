import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveClient, PING_MS, realLiveDeps, type LiveClient } from './liveClient';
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
  vi.unstubAllGlobals();
});

/** Started, ticket fetched, handshake done and the hub's hello received. */
async function connected(hello: Record<string, unknown> = {}): Promise<void> {
  client.start();
  await tick(0);
  live.last().accept();
  live.last().hello(hello);
}

describe('opening the live socket', () => {
  it('asks for a ticket, opens the socket with it and reports open', async () => {
    client.start();
    expect(client.status()).toBe('connecting');
    await tick(0);
    expect(live.tickets).toBe(1);
    expect(live.last().ticket).toBe('live1.t1');
    live.last().accept();
    expect(client.status()).toBe('open');
    live.last().hello({ invites: [{ roomCode: 'ABC234' }] });
    expect(live.frames).toEqual([expect.objectContaining({ type: 'hello', invites: [{ roomCode: 'ABC234' }] })]);
  });

  it('never asks for a ticket or opens a socket for a player with no device credential', async () => {
    live.creds = false;
    client.start();
    await tick(600_000);
    live.resume();
    live.online();
    await tick(600_000);
    expect(live.tickets).toBe(0);
    expect(live.sockets).toHaveLength(0);
    expect(client.status()).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a socket that opened without the sd-live answer is a failed connection', async () => {
    client.start();
    await tick(0);
    live.last().accept('');
    expect(live.last().closedWith).not.toBeNull();
    expect(client.status()).toBe('waiting');
    expect(live.frames).toEqual([]);
    await tick(1000);
    expect(live.tickets).toBe(2);
    expect(live.sockets).toHaveLength(2);
  });

  it('the real socket is opened at /live/ws with the two subprotocol values and no query string', () => {
    const made: { url: string; protocols: string[] }[] = [];
    vi.stubGlobal('WebSocket', class { constructor(url: string, protocols: string[]) { made.push({ url, protocols }); } });
    realLiveDeps().openSocket('live1.abc');
    expect(made).toHaveLength(1);
    expect(made[0]?.url.endsWith('/api/v1/live/ws')).toBe(true);
    expect(made[0]?.url).not.toContain('?');
    expect(made[0]?.url).not.toContain('live1.abc');
    expect(made[0]?.protocols).toEqual(['sd-live', 'live1.abc']);
  });
});

describe('the kill switch (LIVE_MODE)', () => {
  it('poll: no socket is opened and the status says poll', async () => {
    live.answer = { mode: 'poll' };
    client.start();
    await tick(600_000);
    expect(live.sockets).toHaveLength(0);
    expect(client.status()).toBe('poll');
    expect(live.tickets).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('off: no socket, nothing scheduled, the status says off', async () => {
    live.answer = { mode: 'off' };
    client.start();
    await tick(600_000);
    expect(live.sockets).toHaveLength(0);
    expect(client.status()).toBe('off');
    expect(live.tickets).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a mode that was turned back to ws is picked up on the next return to the foreground', async () => {
    live.answer = { mode: 'poll' };
    client.start();
    await tick(0);
    live.pause();
    await tick(120_000);
    live.answer = { mode: 'ws', ticket: 'x', expiresAt: 0, renewS: 180, leaseS: 240 };
    live.resume();
    await tick(0);
    expect(live.sockets).toHaveLength(1);
  });

  it('quick trips to the background in poll mode do not ask for a ticket each time', async () => {
    live.answer = { mode: 'poll' };
    client.start();
    await tick(0);
    for (let i = 0; i < 5; i += 1) {
      live.pause();
      await tick(2000);
      live.resume();
      await tick(2000);
    }
    expect(live.tickets).toBe(1);
    expect(client.status()).toBe('poll');
  });
});

describe('keeping the socket alive', () => {
  it('sends the plain text ping every 25 seconds', async () => {
    await connected();
    expect(PING_MS).toBe(25_000);
    await tick(24_999);
    expect(live.last().sent).toEqual([]);
    await tick(1);
    expect(live.last().sent).toEqual(['ping']);
    await tick(50_000);
    expect(live.last().sent.filter((s) => s === 'ping')).toHaveLength(3);
  });

  it('sends renew every renewS seconds, as the hello said', async () => {
    await connected({ renewS: 100 });
    const renews = (): number => live.last().sent.filter((s) => s === '{"type":"renew"}').length;
    await tick(99_999);
    expect(renews()).toBe(0);
    await tick(1);
    expect(renews()).toBe(1);
    await tick(200_000);
    expect(renews()).toBe(3);
  });

  it('a socket that stopped answering is dropped and opened again', async () => {
    await connected();
    live.last().pongs = false;
    await tick(100_000);
    expect(live.sockets[0]?.closedWith).not.toBeNull();
    expect(live.sockets.length).toBeGreaterThan(1);
  });

  it('pong and text that is not a frame never reach the game', async () => {
    await connected();
    await tick(PING_MS);
    live.last().serve({ noType: true });
    expect(live.frames.map((f) => f.type)).toEqual(['hello']);
  });
});

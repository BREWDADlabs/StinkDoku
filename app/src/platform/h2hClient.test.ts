import { describe, it, expect, afterEach, vi } from 'vitest';
import { FINAL_CLOSE_CODES, H2HClient, MAX_FIRST_CONNECT_ATTEMPTS, MAX_RECONNECT_ATTEMPTS, h2hErrorText, h2hFailureText, type Failure } from './h2hClient';

// Minimal fake WebSocket: records instances so a test can drive open/close/message.
class FakeSocket {
  static instances: FakeSocket[] = [];
  static OPEN = 1;
  url: string;
  readyState = 0;
  listeners: Record<string, ((e?: unknown) => void)[]> = {};
  sent: string[] = [];
  constructor(url: string) { this.url = url; FakeSocket.instances.push(this); }
  addEventListener(type: string, fn: (e?: unknown) => void) { (this.listeners[type] ||= []).push(fn); }
  fire(type: string, payload?: unknown) { for (const fn of this.listeners[type] || []) fn(payload); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; }
  serverOpen() { this.readyState = 1; this.fire('open'); }
  serverClose() { this.readyState = 3; this.fire('close'); }
  serverSend(message: unknown) { this.fire('message', { data: JSON.stringify(message) }); }
}
const last = (): FakeSocket => FakeSocket.instances.at(-1) as FakeSocket;
const first = (): FakeSocket => FakeSocket.instances[0] as FakeSocket;

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); FakeSocket.instances = []; });

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  const status: { connected: boolean }[] = [];
  const messages: { type: string }[] = [];
  const client = new H2HClient({ status: (s) => status.push(s), message: (m) => messages.push(m) });
  return { client, status, messages };
}

/** A client that also records why it gave up. */
function withFailures() {
  const ctx = setup();
  const failed: Failure[] = [];
  ctx.client.handlers.failed = (f) => failed.push(f);
  return { ...ctx, failed };
}
/** The newest socket is refused `rounds` times, with time for the retry after each. */
const failAll = (rounds: number) => {
  for (let i = 0; i < rounds; i += 1) {
    last().fire('close', { code: 1006 });
    vi.advanceTimersByTime(5000);
  }
};

describe('H2HClient', () => {
  it('reconnects after an unexpected close', () => {
    const { client, status } = setup();
    client.connect('wss://x/quick');
    first().serverOpen();
    first().serverClose();
    expect(status.at(-1)).toEqual({ connected: false });
    vi.advanceTimersByTime(600);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('emits nothing and does not reconnect once closed on purpose (quick match -> room)', () => {
    const { client, status, messages } = setup();
    client.connect('wss://x/quick');
    const socket = first();
    socket.serverOpen();
    socket.serverSend({ type: 'matched', roomCode: 'ABCDEF' });
    expect(messages.at(-1)).toEqual({ type: 'matched', roomCode: 'ABCDEF' });
    const before = status.length;
    client.close();
    socket.serverClose(); // the server's own close arrives after ours
    socket.serverSend({ type: 'no_match' });
    vi.advanceTimersByTime(10_000);
    expect(status.length).toBe(before);
    expect(messages.at(-1)?.type).toBe('matched');
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('ignores events from a socket it has already replaced', () => {
    const { client, status } = setup();
    client.connect('wss://x/room');
    const old = first();
    old.serverOpen();
    old.serverClose();
    vi.advanceTimersByTime(600);
    const second = FakeSocket.instances[1] as FakeSocket;
    second.serverOpen();
    const before = status.length;
    old.serverClose(); // late duplicate from the old socket
    expect(status.length).toBe(before);
  });

  it('a retry that was waiting when the player left opens nothing in the next room', () => {
    const { client } = setup();
    client.connect('wss://x/room');
    first().serverOpen();
    first().serverClose(); // a retry is now half a second away
    client.close();
    client.connect('wss://x/other');
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances.map((socket) => socket.url)).toEqual(['wss://x/room', 'wss://x/other']);
  });
});

describe('H2HClient gives up instead of retrying forever', () => {
  it('a room that never answers (wrong code) fails after 3 tries', async () => {
    const { client, failed, status } = withFailures();
    client.connect('wss://x/rooms/WRONG1/ws');
    failAll(MAX_FIRST_CONNECT_ATTEMPTS);
    expect(FakeSocket.instances).toHaveLength(MAX_FIRST_CONNECT_ATTEMPTS);
    expect(failed).toEqual([{ reason: 'unreachable', code: 1006 }]);
    expect(status).toEqual([]); // it was never connected, so there is no "connection lost"
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances).toHaveLength(MAX_FIRST_CONNECT_ATTEMPTS);
  });

  it('a close the server marks as final stops at once', () => {
    const { client, failed } = withFailures();
    client.connect('wss://x/room');
    first().serverOpen();
    first().fire('close', { code: 4002 });
    vi.advanceTimersByTime(60_000);
    expect(failed).toEqual([{ reason: 'closed', code: 4002 }]);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('after a drop it reports the loss once and stops after the retry limit', async () => {
    const { client, failed, status } = withFailures();
    client.connect('wss://x/room');
    first().serverOpen();
    failAll(MAX_RECONNECT_ATTEMPTS);
    expect(status).toEqual([{ connected: true }, { connected: false }]);
    expect(failed).toEqual([{ reason: 'lost', code: 1006 }]);
    expect(FakeSocket.instances).toHaveLength(MAX_RECONNECT_ATTEMPTS);
  });
});

describe('H2HClient reconnect limits', () => {
  it('a reconnect that works resets the count', () => {
    const { client, failed } = withFailures();
    client.connect('wss://x/room');
    first().serverOpen();
    for (let round = 0; round < 4; round += 1) {
      failAll(5);
      last().serverOpen();
    }
    expect(failed).toEqual([]);
  });

  it('can be connected again after it gave up (new identity, then rejoin)', () => {
    const { client, failed } = withFailures();
    client.connect('wss://x/room');
    first().serverOpen();
    first().fire('close', { code: 4001 });
    expect(failed).toHaveLength(1);
    client.connect('wss://x/room');
    last().serverOpen();
    expect(client.closed).toBe(false);
  });
});

describe('head-to-head messages for the player', () => {
  it('keeps the server final close codes', () => expect(FINAL_CLOSE_CODES).toEqual([4001, 4002, 4004]));
  it('names the real problem', () => {
    expect(h2hFailureText({ code: 1006 })).toMatch(/not found/);
    expect(h2hFailureText({ code: 1006 }, { quick: true })).toMatch(/quick match/);
    expect(h2hFailureText({ code: 1006 }, { joined: true })).toMatch(/lost/);
    expect(h2hFailureText({ code: 4002 })).toMatch(/full/);
    expect(h2hErrorText('bad_message')).toBeNull();
    expect(h2hErrorText('rate_limited')).toMatch(/Slow down/);
    expect(h2hErrorText('anything_else')).not.toMatch(/anything_else/);
  });
});

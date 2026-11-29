import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CREDS = { deviceId: 'dev-1', deviceKey: 'key-1', nickname: 'Zippy' };
vi.mock('./api', () => ({ loadCreds: () => CREDS }));
import { H2HClient } from './h2hClient';

class FakeSocket {
  static instances: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 0;
  listeners: Record<string, ((e?: unknown) => void)[]> = {};
  sent: string[] = [];
  constructor(public url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, fn: (e?: unknown) => void) { (this.listeners[type] ||= []).push(fn); }
  fire(type: string) { for (const fn of this.listeners[type] || []) fn(); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; }
  serverOpen() { this.readyState = 1; this.fire('open'); }
  serverClose() { this.readyState = 3; this.fire('close'); }
}
const last = (): FakeSocket => FakeSocket.instances.at(-1) as FakeSocket;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  FakeSocket.instances = [];
});

describe('hello in a friend challenge room', () => {
  it('says auto when the session asked for it, and again after a reconnect', () => {
    const client = new H2HClient();
    client.connect('wss://x/room', { auto: true });
    last().serverOpen();
    expect(JSON.parse(last().sent[0] as string)).toEqual({ type: 'hello', ...CREDS, auto: true });
    last().serverClose();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances).toHaveLength(2);
    last().serverOpen();
    expect(JSON.parse(last().sent[0] as string)).toEqual({ type: 'hello', ...CREDS, auto: true });
  });

  it('a room-code or quick-match hello is byte for byte what it was, also on a client that was in a challenge before', () => {
    const client = new H2HClient();
    client.connect('wss://x/room');
    last().serverOpen();
    expect(last().sent[0]).toBe(JSON.stringify({ type: 'hello', ...CREDS }));
    client.connect('wss://x/room', { auto: true });
    client.connect('wss://x/other');
    last().serverOpen();
    expect(last().sent[0]).toBe(JSON.stringify({ type: 'hello', ...CREDS }));
  });
});

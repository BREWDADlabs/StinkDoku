// Fakes shared by the live socket tests: a socket the test drives by hand, a ticket route that counts its
// calls, and the app going to the background, coming back and getting its network back.
import type { LiveTicket } from './apiTypes';
import type { LiveDeps, LiveFrame, LiveHandlers, LiveStatus, SocketLike } from './liveClient';

type Listener = (event: { data?: unknown; code?: number }) => void;

export class FakeLiveSocket implements SocketLike {
  protocol = '';
  readyState = 0;
  sent: string[] = [];
  /** The code this side closed it with, or null while the client has not closed it. */
  closedWith: number | null = null;
  /** Answers every `ping` with `pong`, as the hub does. */
  pongs = true;
  private readonly listeners: Record<string, Listener[]> = {};
  constructor(readonly ticket: string) {}
  addEventListener(type: string, fn: Listener): void {
    (this.listeners[type] ||= []).push(fn);
  }
  private fire(type: string, event: { data?: unknown; code?: number } = {}): void {
    for (const fn of this.listeners[type] ?? []) fn(event);
  }
  send(data: string): void {
    this.sent.push(data);
    if (data === 'ping' && this.pongs) this.fire('message', { data: 'pong' });
  }
  close(code?: number): void {
    this.readyState = 3;
    this.closedWith = code ?? 1000;
  }
  /** The server finishes the handshake, answering this subprotocol. */
  accept(protocol = 'sd-live'): void {
    this.protocol = protocol;
    this.readyState = 1;
    this.fire('open');
  }
  serve(frame: Record<string, unknown>): void {
    this.fire('message', { data: JSON.stringify(frame) });
  }
  /** The connection ends from the other side (1006 is a refused handshake or a lost network). */
  drop(code = 1006): void {
    this.readyState = 3;
    this.fire('close', { code });
  }
  hello(over: Record<string, unknown> = {}): void {
    this.serve({ type: 'hello', mode: 'ws', renewS: 180, leaseS: 240, serverTime: 0, invites: [], outgoing: [], friends: [], ...over });
  }
}

export interface FakeLive {
  deps: LiveDeps;
  handlers: LiveHandlers;
  sockets: FakeLiveSocket[];
  frames: LiveFrame[];
  statuses: LiveStatus[];
  /** How many times the ticket route was asked. */
  tickets: number;
  /** What the ticket route answers next: a body, or an error to throw. */
  answer: LiveTicket | { throws: unknown };
  creds: boolean;
  /** Between 0 and 1; 0 means no jitter at all. */
  random: number;
  pause(): void;
  resume(): void;
  online(): void;
  last(): FakeLiveSocket;
}

export function fakeLive(): FakeLive {
  const on: Record<'pause' | 'resume' | 'online', (() => void)[]> = { pause: [], resume: [], online: [] };
  const listen = (kind: keyof typeof on) => (fn: () => void): (() => void) => {
    on[kind].push(fn);
    return () => void on[kind].splice(on[kind].indexOf(fn), 1);
  };
  const fire = (kind: keyof typeof on) => (): void => [...on[kind]].forEach((fn) => fn());
  const live: FakeLive = {
    sockets: [],
    frames: [],
    statuses: [],
    tickets: 0,
    answer: { mode: 'ws', ticket: 'live1.t', expiresAt: 0, renewS: 180, leaseS: 240 },
    creds: true,
    random: 0,
    pause: fire('pause'),
    resume: fire('resume'),
    online: fire('online'),
    last: () => live.sockets.at(-1) as FakeLiveSocket,
    handlers: { frame: (f) => void live.frames.push(f), status: (s) => void live.statuses.push(s) },
    deps: {
      hasCreds: () => live.creds,
      async ticket() {
        live.tickets += 1;
        if ('throws' in live.answer) throw live.answer.throws;
        return live.answer.mode === 'ws' ? { ...live.answer, ticket: `live1.t${live.tickets}` } : live.answer;
      },
      openSocket(ticket) {
        const socket = new FakeLiveSocket(ticket);
        live.sockets.push(socket);
        return socket;
      },
      onPause: listen('pause'),
      onResume: listen('resume'),
      onOnline: listen('online'),
      random: () => live.random,
    },
  };
  return live;
}

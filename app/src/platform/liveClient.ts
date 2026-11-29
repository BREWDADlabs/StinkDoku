// The live socket to this player's hub (Friends Live; docs/FRIENDS_PROTOCOL.md sections 3.1, 3.2, 6).
// One socket per app: a single-use ticket from POST /live/ticket travels in the subprotocol header, never in a URL.
// The socket only delivers; everything the player does goes through the HTTP routes.
//
// Rules kept here:
//   no credential    nothing is asked for and nothing is opened.
//   kill switch      the ticket route says ws, poll or off. poll and off open no socket.
//   keep-alive       the text `ping` every 25 s; `renew` every renewS seconds (from the hub's hello).
//   background       the socket stays open for 20 s, with only that one timer and nothing sent. After 20 s it is
//                    closed, and until the app is back there is no timer and no request at all.
//   reconnect        1 s doubling to 30 s with jitter, then 5 minutes; after 20 failures in an hour it stops. A
//                    return to the foreground and the browser's `online` event try again at once, each with a
//                    fresh ticket.
//   close codes      4001: one fresh ticket, one try, then stop for good. 4003 or a `reconnect` frame: fresh ticket
//                    at once.
import type { LiveTicket } from './apiTypes';
import { BACKGROUND_CLOSE_MS, BACKOFF_MS, DEFAULT_RENEW_S, HOUR_MS, JITTER, LONG_WAIT_MS, MAX_FAILURES_PER_HOUR, MODE_RECHECK_MS, PING_MS, SILENT_MS } from './liveDeps';
import type { LiveClient, LiveDeps, LiveFrame, LiveHandlers, LiveStatus, SocketLike } from './liveDeps';

export * from './liveDeps';

type Timer = ReturnType<typeof setTimeout> | null;

class Client implements LiveClient {
  private state: LiveStatus = 'idle';
  private ws: SocketLike | null = null;
  /** Changes whenever an attempt is replaced, so a ticket that arrives late opens nothing. */
  private attempt = 0;
  private hidden = false;
  private hiddenAt = 0;
  private failures: number[] = [];
  private streak = 0;
  private retried4001 = false;
  private revoked = false;
  private renewMs = DEFAULT_RENEW_S * 1000;
  private lastRenew = 0;
  private lastHeard = 0;
  private modeAt = 0;
  private mode: 'poll' | 'off' | null = null;
  private retry: Timer = null;
  private ping: Timer = null;
  private renew: Timer = null;
  private grace: Timer = null;
  private offs: (() => void)[] = [];

  constructor(private readonly deps: LiveDeps, private readonly handlers: LiveHandlers) {}

  status(): LiveStatus {
    return this.state;
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private set(next: LiveStatus): void {
    if (this.state === next) return;
    this.state = next;
    this.handlers.status?.(next);
  }

  start(): void {
    if (!this.deps.hasCreds()) return;
    if (this.offs.length === 0) this.offs = [this.deps.onPause(() => this.onPause()), this.deps.onResume(() => this.onResume()), this.deps.onOnline(() => this.onOnline())];
    if (this.state !== 'idle' && this.state !== 'stopped') return;
    this.revoked = false;
    this.retried4001 = false;
    void this.connect();
  }

  stop(): void {
    this.offs.forEach((off) => off());
    this.offs = [];
    this.halt('idle');
  }

  private clearTimers(): void {
    for (const timer of [this.retry, this.ping, this.renew, this.grace]) if (timer !== null) clearTimeout(timer);
    this.retry = this.ping = this.renew = this.grace = null;
  }

  /** Closes the socket from this side. Its own close event is then ignored. */
  private dropSocket(): void {
    const socket = this.ws;
    this.ws = null;
    try {
      socket?.close(1000, 'bye');
    } catch {
      /* already closed */
    }
  }

  private halt(status: LiveStatus): void {
    this.attempt += 1;
    this.clearTimers();
    this.dropSocket();
    this.set(status);
  }

  /** One attempt: a fresh ticket, then the socket. */
  private async connect(): Promise<void> {
    if (!this.deps.hasCreds() || this.hidden) return;
    this.clearTimers();
    this.dropSocket();
    const attempt = ++this.attempt;
    this.set('connecting');
    let answer: LiveTicket;
    try {
      answer = await this.deps.ticket();
    } catch (error) {
      if (attempt === this.attempt) this.ticketFailed(error);
      return;
    }
    if (attempt !== this.attempt) return;
    if (answer.mode !== 'ws') {
      this.mode = answer.mode;
      this.modeAt = this.now();
      return this.set(answer.mode);
    }
    this.mode = null;
    this.open(answer.ticket);
  }

  private ticketFailed(error: unknown): void {
    const status = (error as { status?: number } | null)?.status ?? 0;
    // 401: the server does not know this device any more. 403: the player is banned. Asking again cannot help.
    if (status === 401 || status === 403) return this.revoke();
    this.failure();
  }

  private revoke(): void {
    this.revoked = true;
    this.halt('stopped');
  }

  private open(ticket: string): void {
    let socket: SocketLike;
    try {
      socket = this.deps.openSocket(ticket);
    } catch {
      return this.failure();
    }
    this.ws = socket;
    const mine = (): boolean => this.ws === socket;
    socket.addEventListener('open', () => mine() && this.onOpen(socket));
    socket.addEventListener('message', (event) => mine() && this.onMessage(event.data));
    socket.addEventListener('close', (event) => mine() && this.onClose(event.code ?? 1006));
    socket.addEventListener('error', () => undefined); // a close event follows
  }

  private onOpen(socket: SocketLike): void {
    // Without the server's `sd-live` answer some engines still open the socket: that is not our hub's handshake.
    if (socket.protocol !== 'sd-live') {
      this.dropSocket();
      return this.failure();
    }
    this.lastHeard = this.now();
    this.set('open');
    this.schedulePing();
  }

  private onMessage(data: unknown): void {
    this.lastHeard = this.now();
    if (typeof data !== 'string' || data === 'pong') return;
    let frame: LiveFrame;
    try {
      frame = JSON.parse(data) as LiveFrame;
    } catch {
      return;
    }
    if (!frame || typeof frame.type !== 'string') return;
    if (frame.type === 'reconnect') return void this.connect(); // merged into another player: a new ticket, a new hub
    if (frame.type === 'hello') this.onHello(frame);
    try {
      this.handlers.frame?.(frame);
    } catch {
      /* a handler that threw must not take the socket down */
    }
  }

  private onHello(frame: LiveFrame): void {
    this.streak = 0;
    this.retried4001 = false;
    const seconds = typeof frame.renewS === 'number' && frame.renewS > 0 ? frame.renewS : DEFAULT_RENEW_S;
    this.renewMs = seconds * 1000;
    this.lastRenew = this.now();
    this.scheduleRenew(this.renewMs);
  }

  private onClose(code: number): void {
    this.ws = null;
    this.clearTimers();
    if (this.hidden) return this.set('paused'); // the app is away: it reconnects when it is back
    if (code === 4003) return void this.connect();
    if (code === 4001) {
      if (this.retried4001) return this.revoke();
      this.retried4001 = true;
      return void this.connect();
    }
    this.failure();
  }

  /** A failed attempt or a lost socket: wait, then try again; stop after 20 in an hour. */
  private failure(): void {
    const now = this.now();
    this.failures = this.failures.filter((at) => now - at < HOUR_MS);
    this.failures.push(now);
    if (this.retried4001) return this.revoke();
    if (this.failures.length >= MAX_FAILURES_PER_HOUR) return this.halt('stopped');
    const random = Math.min(1, Math.max(0, this.deps.random ? this.deps.random() : Math.random()));
    const step = BACKOFF_MS[this.streak];
    const wait = step === undefined ? LONG_WAIT_MS + random * (BACKOFF_MS[BACKOFF_MS.length - 1] as number) : step * (1 - JITTER * random);
    this.streak += 1;
    this.clearTimers();
    this.set('waiting');
    this.retry = setTimeout(() => void this.connect(), wait);
  }

  private schedulePing(): void {
    if (this.ping !== null) clearTimeout(this.ping);
    this.ping = setTimeout(() => {
      this.ping = null;
      if (this.now() - this.lastHeard > SILENT_MS) {
        this.dropSocket();
        return this.failure();
      }
      this.say('ping');
      this.schedulePing();
    }, PING_MS);
  }

  private scheduleRenew(delay: number): void {
    if (this.renew !== null) clearTimeout(this.renew);
    this.renew = setTimeout(() => {
      this.renew = null;
      this.sayRenew();
      this.scheduleRenew(this.renewMs);
    }, delay);
  }

  private sayRenew(): void {
    this.lastRenew = this.now();
    this.say('{"type":"renew"}');
  }

  private say(text: string): void {
    try {
      this.ws?.send(text);
    } catch {
      /* the close event follows */
    }
  }

  private onPause(): void {
    if (this.hidden) return;
    this.hidden = true;
    this.hiddenAt = this.now();
    if (this.state === 'open') {
      // A quick app switch keeps the socket. Nothing is sent meanwhile; the one timer left is the close itself.
      this.clearTimers();
      this.grace = setTimeout(() => this.halt('paused'), BACKGROUND_CLOSE_MS);
    } else if (this.state === 'connecting' || this.state === 'waiting' || this.state === 'poll') this.halt('paused');
  }

  private onResume(): void {
    if (!this.hidden) return;
    this.hidden = false;
    const now = this.now();
    if (this.state === 'open' && now - this.hiddenAt < BACKGROUND_CLOSE_MS) {
      this.clearTimers();
      this.say('ping');
      this.schedulePing();
      const due = this.renewMs - (now - this.lastRenew);
      if (due <= 0) this.sayRenew();
      return this.scheduleRenew(due <= 0 ? this.renewMs : due);
    }
    if (this.state === 'idle' || this.revoked) return;
    if (this.mode !== null && now - this.modeAt < MODE_RECHECK_MS) return this.set(this.mode);
    void this.connect();
  }

  private onOnline(): void {
    if (this.hidden || this.revoked) return;
    if (this.state === 'waiting' || this.state === 'stopped') void this.connect();
  }
}

export const createLiveClient = (deps: LiveDeps, handlers: LiveHandlers = {}): LiveClient => new Client(deps, handlers);

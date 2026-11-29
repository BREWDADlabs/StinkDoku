// Head-to-head WebSocket client for a match room or the quick-match queue. A thin wrapper: connect, `hello` on
// open, JSON message dispatch, `ping` every 15 s, and automatic reconnects after 0.5, 1, 2, then 4 s (the server
// keeps a dropped player's seat for 30 s, which covers these retries).
import { loadCreds } from './api';
import * as config from './config';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const RECONNECT_DELAYS = [500, 1000, 2000, 4000];
const PING_MS = 15_000;
/** The server closes with these codes when trying again cannot help: 4001 bad or missing hello, 4002 room full, 4004 no such room. */
export const FINAL_CLOSE_CODES = [4001, 4002, 4004];
/** A connection that never opens fails this many times before the client gives up (a wrong room code refuses every try). */
export const MAX_FIRST_CONNECT_ATTEMPTS = 3;
/** After a drop, keep trying a little past the server's 30 s grace window, then give up. */
export const MAX_RECONNECT_ATTEMPTS = 10;

export const roomSocketUrl = (code: string): string => `${config.WS_BASE}/h2h/rooms/${code}/ws`;
export const quickMatchSocketUrl = (): string => `${config.WS_BASE}/h2h/quickmatch/ws`;

/** Upper-cases and keeps only the room-code alphabet (no 0, O, 1, I, L). */
export function normalizeRoomCode(input: unknown): string {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => ROOM_CODE_ALPHABET.includes(char))
    .join('')
    .slice(0, 6);
}

export type FailureReason = 'unreachable' | 'lost' | 'closed';
export interface Failure {
  reason: FailureReason;
  code: number;
}
export interface H2hHandlers {
  message?: (data: Record<string, unknown> & { type: string }) => void;
  status?: (status: { connected: boolean }) => void;
  failed?: (failure: Failure) => void;
}

export class H2HClient {
  handlers: H2hHandlers;
  ws: WebSocket | null = null;
  url: string | null = null;
  attempt = 0;
  closed = true;
  pingTimer: ReturnType<typeof setInterval> | null = null;
  /** The retry that is waiting, if any. Cleared whenever the client connects afresh, leaves or gives up. */
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  everOpened = false;
  connected = false;
  /** Friend challenge rooms: this client says `auto: true` in every hello (the room then starts by itself). */
  auto = false;

  constructor(handlers: H2hHandlers = {}) {
    this.handlers = handlers;
  }

  connect(url: string, options: { auto?: boolean } = {}): void {
    this.cancelRetry(); // a retry left over from the room before must not open a second socket to this one
    this.url = url;
    this.auto = options.auto === true;
    this.closed = false;
    this.attempt = 0;
    this.everOpened = false;
    this.connected = false;
    this.open();
  }

  private open(): void {
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url as string);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;
    // Events from a socket already replaced or closed on purpose are ignored, so an old quick-match socket closing
    // cannot mark the next match disconnected.
    const live = (): boolean => !this.closed && this.ws === socket;
    socket.addEventListener('open', () => {
      if (!live()) return;
      this.attempt = 0;
      this.everOpened = true;
      this.connected = true;
      this.handlers.status?.({ connected: true });
      this.sayHello();
      this.startPing();
    });
    socket.addEventListener('message', (event) => {
      if (!live()) return;
      try {
        this.handlers.message?.(JSON.parse(event.data as string));
      } catch {
        /* not JSON, or the handler threw: ignore */
      }
    });
    socket.addEventListener('close', (event) => live() && this.onClose((event as CloseEvent | undefined)?.code ?? 0));
    socket.addEventListener('error', () => undefined); // a close event follows
  }

  private onClose(code: number): void {
    this.stopPing();
    // Tell the game once per drop, not once per failed retry.
    if (this.connected) {
      this.connected = false;
      this.handlers.status?.({ connected: false });
    }
    if (FINAL_CLOSE_CODES.includes(code)) return this.fail(this.everOpened ? 'closed' : 'unreachable', code);
    const limit = this.everOpened ? MAX_RECONNECT_ATTEMPTS : MAX_FIRST_CONNECT_ATTEMPTS;
    if (this.attempt + 1 >= limit) return this.fail(this.everOpened ? 'lost' : 'unreachable', code);
    this.scheduleReconnect();
  }

  /**
   * Stops for good and tells the game why: 'unreachable' (the room never answered), 'lost' (the connection dropped and
   * did not come back) or 'closed' (the server ended it, see FINAL_CLOSE_CODES).
   */
  private fail(reason: FailureReason, code: number): void {
    this.closed = true;
    this.stopPing();
    this.cancelRetry();
    this.ws = null;
    this.handlers.failed?.({ reason, code: code || 0 });
  }

  private scheduleReconnect(): void {
    const delay = RECONNECT_DELAYS[Math.min(this.attempt, RECONNECT_DELAYS.length - 1)] as number;
    this.attempt += 1;
    this.cancelRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closed) this.open();
    }, delay);
  }

  private cancelRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private sayHello(): void {
    const creds = loadCreds();
    if (creds) this.send({ type: 'hello', deviceId: creds.deviceId, deviceKey: creds.deviceKey, nickname: creds.nickname, ...(this.auto ? { auto: true } : {}) });
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => this.send({ type: 'ping', t: Date.now() }), PING_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  send(message: Record<string, unknown>): boolean {
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(message));
        return true;
      }
    } catch {
      /* ignore */
    }
    return false;
  }

  close(): void {
    this.closed = true;
    this.stopPing();
    this.cancelRetry();
    try {
      this.ws?.close(1000, 'leave');
    } catch {
      /* ignore */
    }
    this.ws = null;
  }
}

/** What the player is told when the connection gave up. `joined` = this player had a seat; `quick` = the quick-match queue. */
export function h2hFailureText(failure: { code?: number } | null | undefined, { joined = false, quick = false } = {}): string {
  const code = failure && failure.code;
  if (code === 4002) return 'That room is already full.';
  if (joined) return 'The connection to the match was lost.';
  if (quick) return 'Could not reach quick match. Try again!';
  if (code === 4001) return 'Could not join the match. Try again!';
  return 'That room was not found. Check the code and try again.';
}

/** Text for an `error` message from the room, or null when there is nothing useful to say (bad_message is a late tap). */
export function h2hErrorText(code: string): string | null {
  if (code === 'bad_message') return null;
  if (code === 'rate_limited') return 'Slow down a little!';
  if (code === 'no_room') return 'That room has closed.';
  return 'Something went wrong in the match. Try again!';
}

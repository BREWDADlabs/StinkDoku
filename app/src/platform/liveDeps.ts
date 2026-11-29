// What the live socket client (liveClient.ts) is built from: its limits, its types, and the real ticket route,
// socket, app lifecycle and network events.
import { routes } from './apiRoutes';
import type { LiveTicket } from './apiTypes';
import { loadCreds } from './api';
import * as config from './config';
import { onAppPause, onAppResume } from './native';

export const PING_MS = 25_000;
export const BACKGROUND_CLOSE_MS = 20_000;
export const BACKOFF_MS: readonly number[] = [1000, 2000, 4000, 8000, 16_000, 30_000];
export const LONG_WAIT_MS = 300_000;
export const MAX_FAILURES_PER_HOUR = 20;
/** A socket that has said nothing for this long (not even `pong`) is treated as lost. */
export const SILENT_MS = 60_000;
/** In poll or off mode the ticket route is asked again on a return to the foreground, at most this often. */
export const MODE_RECHECK_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const JITTER = 0.5;
export const DEFAULT_RENEW_S = 180;

/**
 *   idle        never started, or no device credential.
 *   connecting  a ticket is being fetched or the handshake is running.
 *   open        the socket is up.
 *   waiting     the socket is down and a retry is scheduled.
 *   poll, off   the server's kill switch: no socket (off: no polling either).
 *   stopped     gave up: 20 failures in an hour, or the device was refused.
 *   paused      the app is in the background and the socket is closed.
 */
export type LiveStatus = 'idle' | 'connecting' | 'open' | 'waiting' | 'poll' | 'off' | 'stopped' | 'paused';
export interface LiveFrame {
  type: string;
  [key: string]: unknown;
}
type SocketEvent = { data?: unknown; code?: number };
export interface SocketLike {
  readonly protocol: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: SocketEvent) => void): void;
}
export interface LiveDeps {
  hasCreds(): boolean;
  ticket(): Promise<LiveTicket>;
  openSocket(ticket: string): SocketLike;
  onPause(fn: () => void): () => void;
  onResume(fn: () => void): () => void;
  onOnline(fn: () => void): () => void;
  now?(): number;
  /** 0 to 1, for the jitter. */
  random?(): number;
}
export interface LiveHandlers {
  frame?(frame: LiveFrame): void;
  status?(status: LiveStatus): void;
}
export interface LiveClient {
  /** Connects if this device has a credential. Safe to call again. */
  start(): void;
  stop(): void;
  status(): LiveStatus;
}

/** The real ticket route, socket, app lifecycle and network events. */
export function realLiveDeps(): LiveDeps {
  const win = typeof window === 'undefined' ? null : window;
  return {
    hasCreds: () => Boolean(loadCreds()?.deviceId),
    ticket: () => routes.liveTicket(),
    openSocket: (ticket) => new WebSocket(`${config.WS_BASE}/live/ws`, ['sd-live', ticket]) as unknown as SocketLike,
    onPause: (fn) => onAppPause(fn),
    onResume: (fn) => onAppResume(fn),
    onOnline(fn) {
      win?.addEventListener('online', fn);
      return () => win?.removeEventListener('online', fn);
    },
  };
}

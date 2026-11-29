// Head-to-head WebSocket client.
//
// Thin wrapper: connect, `hello` on open, JSON message dispatch, `ping` every
// 15 s, and auto-reconnect with 0.5/1/2/4 s backoff (the server's 30 s grace
// covers these retries).

import { WS_BASE } from './config.js';
import { loadCreds } from './api.js';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const RECONNECT_DELAYS = [500, 1000, 2000, 4000];
const PING_MS = 15_000;
// The server closes with these codes when trying again cannot help (see room.js):
// 4001 bad or missing hello, 4002 room full, 4004 no such room.
export const FINAL_CLOSE_CODES = [4001, 4002, 4004];
// A connection that never opens fails this many times before the client gives up: a room
// that does not exist refuses every attempt (a wrong code used to retry forever).
export const MAX_FIRST_CONNECT_ATTEMPTS = 3;
// After a drop, keep trying a little past the server's 30 s grace window, then give up.
export const MAX_RECONNECT_ATTEMPTS = 10;

export function roomSocketUrl(code) {
  return `${WS_BASE}/h2h/rooms/${code}/ws`;
}

export function quickMatchSocketUrl() {
  return `${WS_BASE}/h2h/quickmatch/ws`;
}

// Upper-cases and keeps only the room-code alphabet (no 0/O/1/I/L).
export function normalizeRoomCode(input) {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => ROOM_CODE_ALPHABET.includes(char))
    .join('')
    .slice(0, 6);
}

export class H2HClient {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.ws = null;
    this.url = null;
    this.attempt = 0;
    this.closed = true;
    this.pingTimer = null;
    this.everOpened = false;
    this.connected = false;
  }

  connect(url) {
    this.url = url;
    this.closed = false;
    this.attempt = 0;
    this.everOpened = false;
    this.connected = false;
    this.open();
  }

  open() {
    let socket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;
    // Events from a socket we already replaced or closed on purpose are ignored, so an
    // old quick-match socket closing can't mark the next match disconnected.
    const live = () => !this.closed && this.ws === socket;
    socket.addEventListener('open', () => {
      if (!live()) return;
      this.attempt = 0;
      this.everOpened = true;
      this.connected = true;
      this.emit('status', { connected: true });
      this.sayHello();
      this.startPing();
    });
    socket.addEventListener('message', (event) => {
      if (!live()) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      this.emit('message', data);
    });
    socket.addEventListener('close', (event) => {
      if (!live()) return;
      this.stopPing();
      // Tell the game once per drop, not once per failed retry.
      if (this.connected) {
        this.connected = false;
        this.emit('status', { connected: false });
      }
      const code = event && event.code;
      if (FINAL_CLOSE_CODES.includes(code)) { this.fail(this.everOpened ? 'closed' : 'unreachable', code); return; }
      const limit = this.everOpened ? MAX_RECONNECT_ATTEMPTS : MAX_FIRST_CONNECT_ATTEMPTS;
      if (this.attempt + 1 >= limit) { this.fail(this.everOpened ? 'lost' : 'unreachable', code); return; }
      this.scheduleReconnect();
    });
    socket.addEventListener('error', () => {
      /* a close event follows */
    });
  }

  // Stops for good and tells the game why:
  //   'unreachable' the room never answered (wrong code, room gone, no connection)
  //   'lost'        the connection dropped and did not come back
  //   'closed'      the server ended it (see FINAL_CLOSE_CODES)
  fail(reason, code) {
    this.closed = true;
    this.stopPing();
    this.ws = null;
    this.emit('failed', { reason, code: code || 0 });
  }

  scheduleReconnect() {
    const delay = RECONNECT_DELAYS[Math.min(this.attempt, RECONNECT_DELAYS.length - 1)];
    this.attempt += 1;
    setTimeout(() => {
      if (!this.closed) this.open();
    }, delay);
  }

  sayHello() {
    const creds = loadCreds();
    if (creds) this.send({ type: 'hello', deviceId: creds.deviceId, deviceKey: creds.deviceKey, nickname: creds.nickname });
  }

  startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => this.send({ type: 'ping', t: Date.now() }), PING_MS);
  }

  stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  send(message) {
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

  close() {
    this.closed = true;
    this.stopPing();
    try {
      if (this.ws) this.ws.close(1000, 'leave');
    } catch {
      /* ignore */
    }
    this.ws = null;
  }

  emit(type, payload) {
    const handler = this.handlers[type];
    if (typeof handler === 'function') handler(payload);
  }
}

// What the player is told when the connection gave up (see H2HClient.fail).
// `joined` = this player had a seat in the room; `quick` = it was the quick-match queue.
export function h2hFailureText(failure, { joined = false, quick = false } = {}) {
  const code = failure && failure.code;
  if (code === 4002) return 'That room is already full.';
  if (joined) return 'The connection to the match was lost.';
  if (quick) return 'Could not reach quick match. Try again!';
  if (code === 4001) return 'Could not join the match. Try again!';
  return 'That room was not found. Check the code and try again.';
}

// Text for an `error` message from the room, or null when there is nothing useful to
// say (`bad_message` is a tap that arrived a moment too late, e.g. Ready after the start).
export function h2hErrorText(code) {
  if (code === 'bad_message') return null;
  if (code === 'rate_limited') return 'Slow down a little!';
  if (code === 'no_room') return 'That room has closed.';
  return 'Something went wrong in the match. Try again!';
}

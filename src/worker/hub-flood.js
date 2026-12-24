// Flood control for a live socket (PlayerHub). A real client sends `renew` about once a minute and nothing else, so the limits
// are far above any honest use. A frame over FRAME_LIMIT closes the socket with 1009, more than RATE_MAX_FRAMES frames in
// RATE_WINDOW_MS with 4009. The counts live in memory only (a hibernated hub starts a new window, which is harmless).
export const FRAME_LIMIT = 4096;
export const CLOSE_TOO_BIG = 1009;
export const CLOSE_FLOOD = 4009;
const RATE_WINDOW_MS = 10_000;
const RATE_MAX_FRAMES = 20;

export function frameSize(message) {
  return typeof message === 'string' ? message.length : message.byteLength;
}

export class FloodGuard {
  constructor() {
    this.windows = new WeakMap(); // socket -> { start, count }
  }

  // Counts one frame; true once the socket has sent more than it may in the current window.
  exceeded(ws, now = Date.now()) {
    const window = this.windows.get(ws);
    if (!window || now - window.start >= RATE_WINDOW_MS) {
      this.windows.set(ws, { start: now, count: 1 });
      return false;
    }
    window.count += 1;
    return window.count > RATE_MAX_FRAMES;
  }
}

import { expect, type APIRequestContext, type Page, type WebSocketRoute } from '@playwright/test';
import { SERVER } from './challengeKit';

// The two-client failure suite: the network made to misbehave on purpose. A request held at the door, a
// room socket that drops and comes back, and the test clock of the suite's own local Worker.

/**
 * Holds this page's next request of that kind at the door, so that two players' requests can be let through at the
 * same moment. `seen` resolves when the request is waiting; `release` lets it (and every later one) through.
 */
export async function holdRequest(page: Page, method: string, pathEnd: RegExp): Promise<{ seen: Promise<void>; release(): void }> {
  let arrived!: () => void;
  let open!: () => void;
  const seen = new Promise<void>((resolve) => (arrived = resolve));
  const gate = new Promise<void>((resolve) => (open = resolve));
  await page.route(
    (url) => pathEnd.test(url.pathname),
    async (route) => {
      if (route.request().method() !== method) return route.fallback();
      arrived();
      await gate;
      return route.fallback();
    },
  );
  return { seen, release: open };
}

const ROOM_SOCKET = /\/api\/v1\/h2h\/rooms\/[A-Z0-9]+\/ws$/;

export interface RoomLink {
  /** The connection is gone: the open socket is cut and every new attempt is refused, until `restore`. */
  drop(): void;
  restore(): void;
  /** Cuts the connection the moment the room sends a frame of this type (which the page never gets). */
  dropOnFrame(type: string): Promise<void>;
  /** New sockets wait here, still connecting, until `release`. */
  hold(): void;
  release(): void;
  /** How many times the page tried to open the room socket. */
  attempts(): number;
}

/**
 * Puts this page's room socket through the test, so a case can take the connection away and give it back. Frames
 * pass through untouched. Call before the page opens a room.
 */
export async function roomLink(page: Page): Promise<RoomLink> {
  const open = new Set<{ page: WebSocketRoute; server: WebSocketRoute }>();
  let down = false;
  let tries = 0;
  let trigger: { type: string; done: () => void } | null = null;
  let gate: Promise<void> | null = null;
  let openGate: (() => void) | null = null;
  const cut = (): void => {
    down = true;
    for (const pair of open) {
      void pair.server.close();
      void pair.page.close({ code: 1001, reason: 'connection lost (test)' });
    }
    open.clear();
  };
  await page.routeWebSocket(ROOM_SOCKET, async (ws) => {
    tries += 1;
    if (gate) await gate;
    if (down) return void ws.close({ code: 1001, reason: 'no connection (test)' });
    const pair = { page: ws, server: ws.connectToServer() };
    open.add(pair);
    pair.server.onMessage((message) => {
      const hit = trigger;
      if (hit && typeof message === 'string' && message.includes(`"type":"${hit.type}"`)) {
        trigger = null;
        cut();
        return hit.done();
      }
      ws.send(message);
    });
  });
  return {
    drop: cut,
    restore: () => void (down = false),
    dropOnFrame: (type) => new Promise<void>((done) => (trigger = { type, done })),
    hold: () => void (gate = new Promise<void>((resolve) => (openGate = resolve))),
    release() {
      openGate?.();
      gate = null;
    },
    attempts: () => tries,
  };
}

/** Moves the clock of the suite's Worker (the dev route exists only on that server; see src/worker/dev-clock.js). */
export async function serverClock(request: APIRequestContext, offsetMs: number): Promise<void> {
  const res = await request.post(`${SERVER}/api/v1/dev/clock`, { data: { offsetMs } });
  expect(res.status(), 'the test clock route of the suite\'s own server').toBe(200);
}

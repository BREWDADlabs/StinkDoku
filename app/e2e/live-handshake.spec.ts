import { expect, request as api, test, type Page } from '@playwright/test';

// The Friends Live handshake in real browsers (docs/FRIENDS_PROTOCOL.md, "Handshake decision"), with real tickets: a
// device is registered, `POST /live/ticket` signs a ticket, and a real browser opens
// `new WebSocket(url, ['sd-live', <ticket>])` against local `wrangler dev`, through the Worker to the PlayerHub
// Durable Object. It must connect, report `sd-live` as the chosen protocol, get the hub's `hello`, be refused with a
// wrong, missing, forged or reused ticket, and never carry anything in the URL.
// Runs in Chrome and in WebKit (playwright.config.ts starts the Worker on port 8791 with its own local database).
const LIVE = (process.env.LIVE_E2E_URL ?? 'http://127.0.0.1:8791').replace(/\/$/, '');
const WS_URL = `${LIVE.replace(/^http/, 'ws')}/api/v1/live/ws`;
const TICKET_SHAPE = /^live1\.[0-9a-f-]{36}\.[0-9a-f-]{36}\.\d+\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/;

interface Device {
  deviceId: string;
  deviceKey: string;
}
// Two devices per browser project, used in turn: a device gets six tickets a minute (RL_LIVE) and registering is
// limited per address, so the tests neither share one device nor make one each.
const devices: Device[] = [];
let turn = 0;

test.beforeAll(async () => {
  const context = await api.newContext();
  for (let i = 0; i < 2; i += 1) {
    const res = await context.post(`${LIVE}/api/v1/device`, { data: { platform: 'web' } });
    expect(res.status(), 'registering a test device on the local Worker').toBe(200);
    devices.push((await res.json()) as Device);
  }
  await context.dispose();
});

/** A fresh, real ticket from the ticket route. */
async function newTicket(): Promise<string> {
  const device = devices[turn % devices.length] as Device;
  turn += 1;
  const context = await api.newContext();
  const res = await context.post(`${LIVE}/api/v1/live/ticket`, { headers: { Authorization: `Device ${device.deviceId}.${device.deviceKey}` } });
  expect(res.status(), 'the ticket route').toBe(200);
  const body = (await res.json()) as { mode: string; ticket: string };
  await context.dispose();
  expect(body.mode).toBe('ws');
  expect(body.ticket).toMatch(TICKET_SHAPE);
  return body.ticket;
}

interface Outcome {
  opened: boolean;
  protocol: string | null;
  hello: unknown;
  closeCode: number | null;
  errored: boolean;
  timedOut: boolean;
}

/** Opens a socket in the page and reports what happened once it has closed. */
function connect(page: Page, url: string, protocols: string[] | null): Promise<Outcome> {
  return page.evaluate(
    ([target, offered]) =>
      new Promise<Outcome>((resolve) => {
        const out: Outcome = { opened: false, protocol: null, hello: null, closeCode: null, errored: false, timedOut: false };
        const ws = offered === null ? new WebSocket(target as string) : new WebSocket(target as string, offered as string[]);
        const timer = setTimeout(() => resolve({ ...out, timedOut: true }), 10_000);
        ws.onopen = () => {
          out.opened = true;
          out.protocol = ws.protocol;
        };
        ws.onmessage = (event) => {
          out.hello = JSON.parse(String(event.data));
          ws.close(1000, 'done');
        };
        ws.onerror = () => {
          out.errored = true;
        };
        ws.onclose = (event) => {
          clearTimeout(timer);
          out.closeCode = event.code;
          resolve(out);
        };
      }),
    [url, protocols] as const,
  );
}

test.beforeEach(async ({ page }) => {
  // Any page of the local Worker will do: the test is about the browser's WebSocket, not the app.
  await page.goto(`${LIVE}/api/v1/health`);
});

test('connects with a real ticket in the subprotocol header, gets sd-live back and the hub\'s hello', async ({ page, browserName }) => {
  const ticket = await newTicket();
  const urls: string[] = [];
  page.on('websocket', (ws) => urls.push(ws.url()));
  const out = await connect(page, WS_URL, ['sd-live', ticket]);
  expect(out, browserName).toMatchObject({ opened: true, protocol: 'sd-live', timedOut: false, closeCode: 1000 });
  // The first frame comes from the hub behind the Worker, and nothing in it repeats the ticket.
  expect(out.hello).toMatchObject({ type: 'hello', mode: 'ws', renewS: 180, leaseS: 240, invites: [], outgoing: [], friends: [] });
  expect(JSON.stringify(out.hello)).not.toContain(ticket);
  expect(urls).toHaveLength(1);
  const seen = new URL(urls[0] as string);
  expect(seen.search).toBe('');
  expect(seen.pathname).toBe('/api/v1/live/ws');
  expect(urls[0]).not.toContain(ticket);

  // A ticket opens one socket: the same ticket again is refused.
  const replay = await connect(page, WS_URL, ['sd-live', ticket]);
  expect(replay).toMatchObject({ opened: false, protocol: null, hello: null, timedOut: false, closeCode: 1006 });
});

// `offer` builds the protocol list; the cases that offer a ticket get a fresh, real one.
const REFUSED: { name: string; ticket: boolean; offer: (ticket: string) => string[] | null }[] = [
  { name: 'no protocol at all', ticket: false, offer: () => null },
  { name: 'sd-live without a ticket', ticket: false, offer: () => ['sd-live'] },
  { name: 'a ticket without sd-live', ticket: true, offer: (ticket) => [ticket] },
  { name: 'a wrong ticket', ticket: false, offer: () => ['sd-live', 'live1.wrong'] },
  { name: 'a ticket with a forged signature', ticket: true, offer: (ticket) => ['sd-live', `${ticket.slice(0, -4)}${ticket.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`] },
  { name: 'a wrong protocol name', ticket: true, offer: (ticket) => ['sd-other', ticket] },
  { name: 'the two values in the wrong order', ticket: true, offer: (ticket) => [ticket, 'sd-live'] },
];
for (const { name, ticket, offer } of REFUSED) {
  test(`is refused with ${name}`, async ({ page }) => {
    const out = await connect(page, WS_URL, offer(ticket ? await newTicket() : ''));
    expect(out).toMatchObject({ opened: false, protocol: null, hello: null, timedOut: false });
    expect(out.closeCode).toBe(1006);
  });
}

test('is refused when the URL carries a query string, even with a good ticket', async ({ page }) => {
  const out = await connect(page, `${WS_URL}?t=1`, ['sd-live', await newTicket()]);
  expect(out).toMatchObject({ opened: false, hello: null, timedOut: false });
  expect(out.closeCode).toBe(1006);
});

test('the route answers plain HTTP with a refusal, never the ticket', async ({ request }) => {
  const ticket = await newTicket();
  const res = await request.get(`${LIVE}/api/v1/live/ws`, { headers: { 'Sec-WebSocket-Protocol': `sd-live, ${ticket}` } });
  expect(res.status()).toBe(426);
  expect(JSON.stringify(res.headers())).not.toContain(ticket);
  expect(await res.text()).not.toContain(ticket);
});

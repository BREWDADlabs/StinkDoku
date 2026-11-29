import { expect, test, type Page } from '@playwright/test';
import { SIZES } from './sizes';

// The room-code lobby fits the screen at every size (no row may stick out past the right edge), and the Ready
// button says it is waiting after the tap. The server is played by the test: the device and room calls and the room
// socket are answered here, so the real lobby screen is drawn without a Worker.
const ME = { slot: 'p1', nickname: 'Sparky Scales', connected: true, ready: false };
const OTHER = { slot: 'p2', nickname: 'Marshmallow Thunderclaw', connected: false, ready: false };

async function openLobby(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('stinky-seen-how', '1'));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/device') && route.request().method() === 'POST') return route.fulfill({ json: { deviceId: '00000000-0000-4000-8000-00000000000a', deviceKey: 'test-key', nickname: ME.nickname } });
    if (path.endsWith('/h2h/rooms')) return route.fulfill({ json: { roomCode: 'ABC234' } });
    return route.fulfill({ status: 404, json: { error: 'not_found' } });
  });
  await page.routeWebSocket(/\/api\/v1\/h2h\/rooms\/ABC234\/ws$/, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string };
      if (message.type === 'hello') {
        ws.send(JSON.stringify({ type: 'welcome', roomCode: 'ABC234', you: { slot: 'p1', nickname: ME.nickname }, phase: 'lobby', players: [ME, OTHER] }));
        ws.send(JSON.stringify({ type: 'lobby', players: [ME, OTHER] }));
      }
      if (message.type === 'ready') ws.send(JSON.stringify({ type: 'lobby', players: [{ ...ME, ready: true }, OTHER] }));
    });
  });
  await page.goto('/#/');
  await page.getByRole('button', { name: /Play a friend/i }).first().click();
  await page.getByRole('button', { name: 'Create a room' }).click();
  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  await expect(page.locator('.list-row')).toHaveCount(2);
}

/** Widths of the lobby: the screen, the page, and how far each row reaches to the right. */
function measure(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('main.screen-h2h') as HTMLElement;
    const rows = [...main.querySelectorAll<HTMLElement>('.list-row')].map((row) => Math.round(row.getBoundingClientRect().right * 100) / 100);
    const inner = main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight);
    return { scrollWidth: main.scrollWidth, clientWidth: main.clientWidth, pageScrollWidth: document.documentElement.scrollWidth, viewport: window.innerWidth, rows, inner: Math.round(inner * 100) / 100 };
  });
}

for (const size of SIZES) {
  test(`${size.name}: the lobby fits, no row past the right edge`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await openLobby(page);
    for (const step of ['before Ready', 'after Ready'] as const) {
      if (step === 'after Ready') {
        await page.getByRole('button', { name: 'I’m ready' }).click();
        await expect(page.getByRole('button', { name: 'Ready! Waiting…' })).toBeDisabled();
      }
      const m = await measure(page);
      expect(m.scrollWidth, `${step}: lobby scrollWidth <= clientWidth`).toBeLessThanOrEqual(m.clientWidth);
      expect(m.pageScrollWidth, `${step}: the page does not scroll sideways`).toBeLessThanOrEqual(m.viewport);
      for (const right of m.rows) expect(right, `${step}: a player row ends inside the lobby's content box`).toBeLessThanOrEqual(m.inner + 0.5);
    }
  });
}

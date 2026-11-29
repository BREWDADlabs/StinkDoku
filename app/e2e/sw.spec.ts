import { cpSync, mkdtempSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// The service worker. Served by a tiny static server over a copy of app/dist, like the host does it:
// / is the game page, /privacy is privacy.html with a plain 200 (no redirect), unknown paths are 404.
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

interface Host {
  url: string;
  dir: string;
  close(): Promise<void>;
}
async function serve(): Promise<Host> {
  const dir = mkdtempSync(join(tmpdir(), 'sd-dist-'));
  cpSync(resolve('app/dist'), dir, { recursive: true });
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    const candidates = path === '/' ? ['index.html'] : [path.slice(1), path.slice(1) + '.html'];
    const file = candidates.map((c) => join(dir, c)).find((f) => existsSync(f) && statSync(f).isFile());
    if (!file || path.endsWith('/index.html')) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/`, dir, close: () => new Promise((ok) => server.close(() => ok())) };
}

const controlled = (page: Page): Promise<unknown> => page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 15_000 });
const cacheNames = (page: Page): Promise<string[]> => page.evaluate(() => caches.keys());
// For polling across the reload an update triggers: a read that lands while the page is navigating counts as
// "nothing yet" and is tried again, instead of failing the test.
const cacheNamesSoon = (page: Page): Promise<string[]> => cacheNames(page).catch(() => []);

test('a second visit works with the network off', async ({ page, context }) => {
  const host = await serve();
  try {
    await page.goto(host.url);
    await expect(page.getByRole('grid')).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await controlled(page);
    expect((await cacheNames(page)).filter((n) => n.startsWith('stinky-dragons-'))).toHaveLength(1);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Play tutorial 1' })).toBeVisible();
    await page.goto(host.url + 'privacy');
    await expect(page.locator('body')).not.toBeEmpty();
  } finally {
    await host.close();
  }
});

test('an update waits, shows Update ready, and swaps cleanly on Reload', async ({ page, context }) => {
  const host = await serve();
  try {
    await page.goto(host.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await controlled(page);
    const [oldCache] = (await cacheNames(page)).filter((n) => n.startsWith('stinky-dragons-'));
    const oldVersion = (oldCache ?? '').replace('stinky-dragons-', '');
    expect(oldVersion).toMatch(/^[0-9a-f]{12}$/);

    const swPath = join(host.dir, 'sw.js');
    writeFileSync(swPath, readFileSync(swPath, 'utf8').split(oldVersion).join('vtwo000000000'));
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
    await expect(page.getByRole('status').filter({ hasText: 'Update ready' })).toBeVisible({ timeout: 15_000 });
    expect(await cacheNames(page)).toContain(oldCache); // the old version still runs the page

    await page.getByRole('button', { name: 'Reload' }).click();
    await page.waitForLoadState('load');
    await expect(page.getByRole('button', { name: 'Play tutorial 1' })).toBeVisible();
    await expect.poll(() => cacheNamesSoon(page)).toEqual(expect.arrayContaining(['stinky-dragons-vtwo000000000']));
    await expect.poll(async () => (await cacheNames(page).catch(() => [oldCache ?? ''])).includes(oldCache ?? '')).toBe(false);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Play tutorial 1' })).toBeVisible();
  } finally {
    await host.close();
  }
});

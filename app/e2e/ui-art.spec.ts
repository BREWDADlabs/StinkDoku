import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

// The UI art in its five places, on a phone-sized screen, light and dark: the win frame over the revealed
// picture, the out-of-puff sheet, the empty Scrapbook, the head-to-head lobby while waiting, and the tutorial coach.
// Each place is checked (the picture is there, loaded, not stretched, and nothing is wider than the screen) and a
// screenshot is kept with the test's output (test-results/). Nothing here needs the Worker: the lobby's server is faked, and
// the reveal's pictures (which the preview server would ask the Worker for) are served from app/static/scenes, with
// one picture in the list for a win so the screenshots are the same every run.
// Without the service worker, so the scene requests below reach this test's own answers.
test.use({ serviceWorkers: 'block' });

/** Where a screenshot of the running test goes: its own folder under test-results/. */
const shot = (name: string): string => test.info().outputPath(name);
const SCENE = 'jungle-glade';
const LEVEL = 12; // "level 2"; the dragon over the frame is ((12 - 1) % 9) + 1 = 3
const SAVE = { unlocked: LEVEL, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

/** The scene library, from the files in the repository; `only` cuts it down to one picture. */
async function serveScenes(page: Page, only: string | null): Promise<void> {
  const manifest = JSON.parse(readFileSync('app/static/scenes/manifest.json', 'utf8')) as { scenes: { id: string }[] };
  await page.route('**/scenes/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop() as string;
    if (file === 'manifest.json') return route.fulfill({ json: { ...manifest, scenes: manifest.scenes.filter((s) => only === null || s.id === only) } });
    return /^[a-z0-9-]+\.webp$/.test(file) ? route.fulfill({ path: `app/static/scenes/${file}` }) : route.fulfill({ status: 404 });
  });
}

async function start(page: Page, theme: 'light' | 'dark', o: { width?: number; fresh?: boolean; scene?: string } = {}): Promise<void> {
  await page.setViewportSize({ width: o.width ?? 375, height: 812 });
  await page.emulateMedia({ colorScheme: theme });
  await serveScenes(page, o.scene ?? null);
  if (!o.fresh) {
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    }, SAVE);
  }
  await page.goto('/');
}

/** The picture has loaded and is drawn at its own shape (not stretched), inside the screen. */
async function expectDrawn(page: Page, selector: string): Promise<void> {
  const img = page.locator(selector);
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  const m = await img.evaluate((el: HTMLImageElement) => {
    const r = el.getBoundingClientRect();
    return { shape: r.width / r.height, own: el.naturalWidth / el.naturalHeight, left: r.left, right: r.right, alt: el.getAttribute('alt') };
  });
  expect(Math.abs(m.shape - m.own), `${selector} keeps its shape`).toBeLessThan(0.02);
  expect(m.left).toBeGreaterThanOrEqual(0);
  expect(m.right).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(m.alt).toBe('');
}

const noSideScroll = (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function winLevel(page: Page): Promise<void> {
  const puzzle = levelPuzzle(LEVEL);
  await page.getByRole('button', { name: /Play level 2/ }).click();
  const cells = page.getByRole('gridcell');
  await expect(cells).toHaveCount(puzzle.n * puzzle.n);
  for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
}

/** The frame is up, all three layers loaded, and its short fade has finished. */
async function frameReady(page: Page): Promise<void> {
  const frame = page.locator('.board-frame > .win-frame');
  await expect(frame).toBeVisible();
  await expect.poll(() => frame.locator('img').evaluateAll((imgs) => imgs.length === 3 && imgs.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await expect.poll(() => frame.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
}

for (const theme of ['light', 'dark'] as const) {
  test(`win frame, ${theme}: the frame is over the whole picture only, and Replay and Continue still work`, async ({ page }) => {
    await start(page, theme, { scene: SCENE });
    await winLevel(page);
    // While the tiles turn there is a Skip button and no frame.
    await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
    expect(await page.locator('.win-frame').count()).toBe(0);
    await page.getByRole('button', { name: 'Skip' }).click();
    await frameReady(page);
    await expect(page.locator('.win-frame')).toHaveAttribute('data-dragon', '3'); // the frame dragon goes round the nine dragons by level
    // The frame covers the board frame exactly, and takes no taps.
    const [board, frame] = await Promise.all([page.locator('.board-frame').boundingBox(), page.locator('.win-frame').boundingBox()]);
    expect(Math.abs(frame!.width - frame!.height)).toBeLessThan(1);
    expect(frame!.x).toBeGreaterThanOrEqual(board!.x);
    expect(frame!.x + frame!.width).toBeLessThanOrEqual(board!.x + board!.width + 0.5);
    expect(await page.locator('.win-frame').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    expect(await noSideScroll(page)).toBe(true);
    await page.screenshot({ path: shot(`win-frame-${theme}.png`) });
    // Replay: the frame goes while the tiles turn again, and comes back with the picture.
    await page.getByRole('button', { name: 'Replay' }).click();
    await expect(page.locator('.win-frame')).toHaveCount(0);
    await page.getByRole('button', { name: 'Skip' }).click();
    await frameReady(page);
    // Continue: the second step, the results sheet, is unchanged.
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next level' })).toBeVisible();
    await expect(page.locator('.win-frame')).toHaveCount(0);
  });

  test(`out of puff, ${theme}: the loss picture is above the buttons`, async ({ page }) => {
    await start(page, theme);
    const puzzle = levelPuzzle(LEVEL);
    await page.getByRole('button', { name: /Play level 2/ }).click();
    const cells = page.getByRole('gridcell');
    await expect(cells).toHaveCount(puzzle.n * puzzle.n);
    // A dragon on a wrong square costs a puff: three of them end the game.
    for (let row = 0; row < 3; row++) await cells.nth(row * puzzle.n + (((puzzle.solution[row] as number) + 1) % puzzle.n)).dblclick();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Out of puff');
    await expectDrawn(page, '[role=dialog] img.ui-art-loss');
    const art = await page.locator('img.ui-art-loss').boundingBox();
    const tryAgain = await dialog.getByRole('button', { name: 'Try again' }).boundingBox();
    expect(art!.y + art!.height).toBeLessThanOrEqual(tryAgain!.y);
    expect(tryAgain!.y + tryAgain!.height, 'the buttons are on the screen').toBeLessThanOrEqual(812);
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 }); // the "nope" toast has gone, and the sheet has slid in
    await page.screenshot({ path: shot(`out-of-puff-${theme}.png`) });
  });

  test(`empty Scrapbook, ${theme}: the empty-book picture`, async ({ page }) => {
    await start(page, theme);
    await page.getByRole('button', { name: 'Scrapbook' }).click();
    await expect(page.getByRole('heading', { name: 'Scrapbook' })).toBeVisible();
    await expect(page.getByText(/^0 of \d+ found$/)).toBeVisible();
    await expectDrawn(page, 'img.ui-art-scrapbook-empty');
    expect(await noSideScroll(page)).toBe(true);
    await page.screenshot({ path: shot(`scrapbook-empty-${theme}.png`) });
  });

  test(`lobby, ${theme}: the waiting picture while the host is alone`, async ({ page }) => {
    // A pretend server: it makes a device, a room, and welcomes the host into an empty lobby.
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().method() === 'POST' && path.endsWith('/device')) return route.fulfill({ json: { deviceId: 'e2e-device', deviceKey: 'e2e-key', nickname: 'Sunny Dragon' } });
      if (route.request().method() === 'POST' && path.endsWith('/h2h/rooms')) return route.fulfill({ json: { roomCode: 'ABC234' } });
      return route.fulfill({ status: 503, json: { error: 'server_error' } });
    });
    await page.routeWebSocket(/\/api\/v1\/h2h\/rooms\/ABC234\/ws$/, (ws) => {
      ws.onMessage((raw) => {
        if (JSON.parse(String(raw)).type === 'hello') ws.send(JSON.stringify({ type: 'welcome', you: { slot: 1 }, players: [{ slot: 1, nickname: 'Sunny Dragon', ready: false, connected: true }] }));
      });
    });
    await start(page, theme);
    await page.getByRole('button', { name: /Play a friend/i }).first().click();
    await page.getByRole('button', { name: 'Create a room' }).click();
    await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible();
    await expect(page.locator('.code-display')).toHaveText('ABC234');
    await expect(page.getByRole('button', { name: 'Share code' })).toBeVisible();
    await expectDrawn(page, 'img.ui-art-waiting');
    expect(await noSideScroll(page)).toBe(true);
    await page.screenshot({ path: shot(`lobby-waiting-${theme}.png`) });
  });

  test(`coach, ${theme}: the egg stands left of the bubble and the board still fits`, async ({ page }) => {
    await start(page, theme, { fresh: true });
    await expect(page.getByRole('grid')).toBeVisible();
    await expect(page.locator('.coach-text')).toBeVisible();
    await expectDrawn(page, '.coach .egg img'); // level 1: the green dragon is still an egg
    const [art, bubble, tools] = await Promise.all([page.locator('.coach .egg').boundingBox(), page.locator('.coach-bubble').boundingBox(), page.getByRole('toolbar').boundingBox()]);
    expect(art!.x + art!.width, 'the egg is left of the words').toBeLessThanOrEqual(bubble!.x);
    expect(tools!.y + tools!.height, 'the tools are on the screen').toBeLessThanOrEqual(812);
    await expect(page.locator('img.ui-art-coach')).toHaveCount(0); // the grown-up coach picture comes in at level 9
    expect(await noSideScroll(page)).toBe(true);
    await page.screenshot({ path: shot(`coach-${theme}.png`) });
  });
}

test('at 320 px wide nothing spills: the frame, its bar, the sheet and the coach with its egg', async ({ page }) => {
  await start(page, 'light', { width: 320, fresh: true });
  await expect(page.locator('.coach-text')).toBeVisible();
  await expect(page.locator('img.ui-art-coach')).toHaveCount(0);
  await expect(page.locator('.coach .egg')).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  await page.screenshot({ path: shot('coach-320-light.png') });

  const wide = await page.context().newPage();
  await start(wide, 'light', { width: 320, scene: SCENE });
  await winLevel(wide);
  await wide.getByRole('button', { name: 'Skip' }).click();
  await frameReady(wide);
  expect(await noSideScroll(wide)).toBe(true);
  for (const name of ['Replay', 'Continue']) {
    const b = await wide.getByRole('button', { name }).boundingBox();
    expect(b!.x, name).toBeGreaterThanOrEqual(0);
    expect(b!.x + b!.width, name).toBeLessThanOrEqual(320);
    expect(b!.y + b!.height, name).toBeLessThanOrEqual(812);
  }
  await wide.screenshot({ path: shot('win-frame-320-light.png') });
  await wide.getByRole('button', { name: 'Continue' }).click();
  await expect(wide.getByRole('dialog')).toBeVisible();
});

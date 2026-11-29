import { expect, test, type Page } from '@playwright/test';

// Parking in a real browser: a level with marks, an undo step and a used hint is parked, the page is reloaded (the
// app was killed during the match), and after "tap to carry on" the board, undo, hint count, clock and pause state
// are the same. The spec parks through window.__sdDev, with no server and no second player; that hook exists only
// on the Vite dev server (see playwright.config.ts). Storage, Web Locks and the boot path are the real ones.
const DEV = (process.env.DEV_E2E_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '');
const PARKED = 'stinky-dragons-parked-v1';
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };
const COVER = 'Welcome back, tap to carry on';

interface Dev {
  store: {
    play: { value: { marks: number[]; undo: number[][]; redo: number[][]; hintsUsed: number; puffs: number; puzzle: unknown } | null };
    paused: { value: boolean };
    held: { value: boolean };
    elapsedMs: { value: number };
    hint: { value: unknown };
    level: { value: number | null };
    startPlay(o: { mode: string; puzzle: unknown; date?: string }): void;
  };
  nav: { stack: { value: string[] } };
  parking: { park(o?: { roomCode?: string }): Promise<{ ok: boolean; reason?: string }> };
}
declare global {
  interface Window {
    __sdDev: Dev;
  }
}

/** The game as the store holds it. */
const gameState = (page: Page) =>
  page.evaluate(() => {
    const { store, nav } = window.__sdDev;
    const play = store.play.value;
    return { marks: play?.marks, undo: play?.undo, redo: play?.redo, hintsUsed: play?.hintsUsed, puffs: play?.puffs, paused: store.paused.value, hint: store.hint.value, level: store.level.value, nav: nav.stack.value };
  });
const cellLabels = (page: Page) => page.getByRole('gridcell').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('aria-label')?.replace(', hinted square, scratch it out', '').replace(', hinted square', '') ?? null));
const parkedText = (page: Page) => page.evaluate((key) => localStorage.getItem(key), PARKED);
const clockText = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** Opens level 2 (stored level 12) and plays a little: three claws, one undone, and a hint. */
async function playALittle(page: Page): Promise<void> {
  await page.addInitScript((save) => {
    if (sessionStorage.getItem('seeded')) return; // only the first load of this tab: a reload must find what the app wrote
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-friends-live', '1'); // Friends Live is a tester-menu switch, off by default
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, SAVE);
  await page.goto(`${DEV}/`);
  await page.getByRole('button', { name: /Play level 2/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  const cells = page.getByRole('gridcell');
  for (const index of [0, 7, 9]) {
    await cells.nth(index).click();
    await page.waitForTimeout(450); // longer than the double-tap window, so each is its own tap
  }
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: /^Hint/ }).click();
  await expect(page.locator('.hint-panel')).toBeVisible();
  await page.waitForTimeout(1200);
}

/** Parks, lets a match take the store over, and returns the snapshot that was written. */
async function parkForMatch(page: Page): Promise<{ elapsedMs: number; paused: boolean; play: { undo: number[][]; redo: number[][] } }> {
  const result = await page.evaluate(() => window.__sdDev.parking.park({ roomCode: 'ABC234' }));
  expect(result).toMatchObject({ ok: true });
  await page.evaluate(() => {
    const { store } = window.__sdDev;
    store.startPlay({ mode: 'h2h', puzzle: store.play.value?.puzzle, date: '2026-11-18' });
  });
  const text = await parkedText(page);
  expect(text).not.toBeNull();
  return JSON.parse(text as string);
}

test('a running game survives the app being killed during a match', async ({ page }) => {
  await playALittle(page);
  const before = await gameState(page);
  const labels = await cellLabels(page);
  expect(before.undo?.length).toBe(2);
  expect(before.redo?.length).toBe(1);
  expect(before.hintsUsed).toBe(1);
  expect(before.paused).toBe(false);
  const snap = await parkForMatch(page);
  expect(snap.elapsedMs).toBeGreaterThan(1000);

  await page.reload(); // the app is killed and opened again

  const cover = page.getByRole('button', { name: COVER });
  await expect(cover).toBeVisible();
  expect(await parkedText(page), 'the parked key is deleted once the restore is verified').toBeNull();
  expect(await cellLabels(page)).toEqual(labels);
  await expect(page.locator('.time')).toHaveText(clockText(snap.elapsedMs));
  await expect(page.locator('.toolbar')).toHaveAttribute('inert', '');
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__sdDev.store.elapsedMs.value), 'the clock is stopped behind the cover').toBe(snap.elapsedMs);

  await cover.click(); // tap to carry on

  await expect(cover).toHaveCount(0);
  expect(await gameState(page)).toEqual(before);
  expect(await cellLabels(page)).toEqual(labels);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Hint/ }).locator('.badge')).toHaveText('2');
  await expect(page.locator('.hint-panel')).toBeVisible();
  await expect(page.locator('.pause-cover')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__sdDev.store.elapsedMs.value), { message: 'the clock runs again' }).toBeGreaterThan(snap.elapsedMs + 500);

  // The undo stack is the real one: one step back is the board before the second claw.
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await gameState(page)).marks).toEqual(before.undo?.[1]);
});

test('a paused game is still paused after "tap to carry on", with the same clock', async ({ page }) => {
  await playALittle(page);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const before = await gameState(page);
  expect(before.paused).toBe(true);
  const snap = await parkForMatch(page);
  expect(snap.paused).toBe(true);

  await page.reload();

  const cover = page.getByRole('button', { name: COVER });
  await expect(cover).toBeVisible();
  await cover.click();
  await expect(page.getByRole('button', { name: 'Paused. Tap to resume.' })).toBeVisible();
  expect(await gameState(page)).toEqual(before);
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => window.__sdDev.store.elapsedMs.value)).toBe(snap.elapsedMs);
  await expect(page.locator('.time')).toHaveText(clockText(snap.elapsedMs));
});

test('a second tab leaves the parked game alone while the first is in its match, and restores it once that tab is closed', async ({ page, context }) => {
  await playALittle(page);
  const before = await gameState(page);
  const snap = await parkForMatch(page);
  const text = await parkedText(page);

  const second = await context.newPage();
  await second.goto(`${DEV}/`);
  await second.waitForFunction(() => Boolean(window.__sdDev)); // booted
  await expect(second.getByRole('button', { name: COVER })).toHaveCount(0);
  expect(await second.evaluate(async () => (await navigator.locks.query()).held?.map((lock) => lock.name))).toContain('sd-parked');
  expect(await second.evaluate(() => window.__sdDev.parking.park())).toEqual({ ok: false, reason: 'other-tab' });
  expect(await parkedText(second), 'not restored and not overwritten').toBe(text);

  await page.close(); // the first tab is gone: its lock is free and the key is an orphan

  await second.reload();
  const cover = second.getByRole('button', { name: COVER });
  await expect(cover).toBeVisible();
  expect(await parkedText(second)).toBeNull();
  await cover.click();
  expect(await gameState(second)).toEqual(before);
  expect(snap.play.undo.length).toBe(2);
});

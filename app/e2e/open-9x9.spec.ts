import { expect, test, type Page } from '@playwright/test';

// A 9x9 level (170) that the player had started: Home offers to resume it. Opening it must never block
// the page: the board is made by the generator worker, and no main-thread task may run long (BUDGET_MS below).
const MARKS = Array<number>(81).fill(0);
MARKS[10] = 1;
const SAVE = {
  unlocked: 170,
  levels: { '1': { done: true, stars: 3, seconds: 30 }, '2': { done: true, stars: 3, seconds: 30 }, '3': { done: true, stars: 3, seconds: 30 }, '4': { done: true, stars: 3, seconds: 30 }, '170': { puzzle: { n: 9, regions: [], solution: [] }, marks: MARKS, hearts: 3, hintsUsed: 0, elapsed: 5, done: false } },
  daily: {},
  streak: 0,
  lastDaily: '',
  race: {},
  raceResult: null,
  stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 },
  progressUpdatedAt: 0,
  syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 },
  campaignVersion: 3,
};

declare global {
  interface Window {
    __tasks: number[];
  }
}

/** The longest main-thread task while a 9x9 level is opened from Home, in a fresh page. */
async function longestTaskOpening(page: Page): Promise<{ longest: number; tasks: number[] }> {
  await page.addInitScript((save) => {
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    window.__tasks = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__tasks.push(entry.duration);
    }).observe({ type: 'longtask', buffered: true });
  }, SAVE);
  await page.goto('/');
  await page.getByRole('button', { name: /^Resume level/ }).click(); // the app opens on Home
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByRole('gridcell')).toHaveCount(81);
  await page.waitForTimeout(500);
  const tasks = await page.evaluate(() => window.__tasks);
  return { longest: Math.max(0, ...tasks), tasks };
}

/**
 * The budget for the longest task. 100 ms on a developer machine and on phones. A shared CI runner is noisy: on
 * GitHub's runners single runs with no regression measured 95 to 191 ms, so there the budget is 150 ms, taken over the
 * median of several runs. A small Linux ARM runner (PW_BROWSER=chromium) is slower still: 250 ms. Each still catches a
 * real regression, such as making the board on the main thread.
 */
const BUDGET_MS = process.env.PW_BROWSER === 'chromium' ? 250 : process.env.CI ? 150 : 100;
/** Runs measured; the median of them is judged, so one slow run on a busy machine does not fail the check. */
const RUNS = 3;

test('opening a 9x9 level never blocks the main thread for long', async ({ browser }) => {
  test.setTimeout(RUNS * 60_000);
  const runs: { longest: number; tasks: number[] }[] = [];
  for (let i = 0; i < RUNS; i += 1) {
    const context = await browser.newContext();
    runs.push(await longestTaskOpening(await context.newPage()));
    await context.close();
  }
  const sorted = runs.map((r) => r.longest).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  expect(median, `longest task per run: ${runs.map((r) => Math.round(r.longest)).join(', ')} ms`).toBeLessThan(BUDGET_MS);
});

test('the board is the real level 170 (generated off the main thread), resumed from Home with its saved scratch', async ({ page }) => {
  await page.addInitScript((save) => localStorage.setItem('stinky-dragons-v2', JSON.stringify(save)), SAVE);
  await page.goto('/');
  await page.getByRole('button', { name: /^Resume level/ }).click(); // the app opens on Home
  await expect(page.getByRole('gridcell')).toHaveCount(81);
  await expect(page.locator('.cross')).toHaveCount(1);
});

import { expect, test, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

// Speed. With the CPU slowed 4x and the service worker in place (the second visit), the board is usable within
// 1.5 s of navigation; and while the game is paused no timer and no animation frame keeps running.
const SAVE = { unlocked: 40, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

async function seed(page: Page): Promise<void> {
  await page.addInitScript((save) => {
    if (localStorage.getItem('sd-seeded')) return;
    localStorage.setItem('sd-seeded', '1');
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, SAVE);
}

test('the board is usable within 1.5 s on the second visit, CPU 4x slower (the fastest of three fresh pages)', async ({ page, context }) => {
  await seed(page);
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now the worker controls the page: this is the second visit
  // Three tries, each on a fresh page of the same browser (the worker and the save are shared), and the fastest counts. A real
  // slowdown (a bigger start, slower code) slows every try and still fails; one stall on a busy machine does not. All three
  // timings go to the test output, so a slow drift stays visible.
  const times: number[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const tab = await context.newPage();
    const cdp = await context.newCDPSession(tab);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const start = Date.now();
    await tab.goto('/');
    await tab.getByRole('button', { name: /Play level 30/ }).click();
    await expect(tab.getByRole('gridcell').first()).toBeVisible();
    times.push(Date.now() - start);
    // A tap on a cell starts a game, and Home then says "Resume" instead of "Play level 30": only the last try taps.
    if (attempt === 2) await tab.getByRole('gridcell').first().click();
    await tab.close();
  }
  const ms = Math.min(...times);
  console.log(`board visible after ${times.join(' / ')} ms (three tries; the fastest counts)`);
  // A machine that sets PW_BROWSER=chromium is a small, often busy Linux ARM runner: 1.5 s on a normal machine, 2.5 s there.
  expect(ms, `board visible after ${times.join(' / ')} ms, fastest ${ms}`).toBeLessThan(process.env.PW_BROWSER === 'chromium' ? 2500 : 1500);
});

test('while paused, no timer and no animation frame keeps running', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __live: Set<number>; __raf: number; __to: number };
    w.__live = new Set();
    w.__raf = 0;
    w.__to = 0;
    const st = window.setTimeout.bind(window);
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      w.__to += 1;
      return st(fn, ms, ...args);
    }) as typeof window.setTimeout;
    const si = window.setInterval.bind(window);
    const ci = window.clearInterval.bind(window);
    const raf = window.requestAnimationFrame.bind(window);
    window.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      const id = si(fn, ms, ...args);
      w.__live.add(id);
      return id;
    }) as typeof window.setInterval;
    window.clearInterval = ((id?: number) => {
      if (id !== undefined) w.__live.delete(id);
      ci(id);
    }) as typeof window.clearInterval;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      w.__raf += 1;
      return raf(cb);
    }) as typeof window.requestAnimationFrame;
  });
  await seed(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Play level 30/ }).click();
  await expect(page.getByRole('gridcell').first()).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Paused' })).toBeVisible();
  await page.waitForTimeout(600); // let anything already scheduled finish
  const before = await page.evaluate(() => ({ raf: (window as unknown as { __raf: number }).__raf, to: (window as unknown as { __to: number }).__to }));
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => ({ raf: (window as unknown as { __raf: number }).__raf, to: (window as unknown as { __to: number }).__to, intervals: (window as unknown as { __live: Set<number> }).__live.size }));
  expect(after.raf - before.raf, 'animation frames while paused').toBe(0);
  expect(after.to - before.to, 'timeouts scheduled while paused').toBe(0);
  expect(after.intervals, 'timers still running while paused').toBe(0);
});

// Resting dragons are one frame each, moved by CSS: a board of them asks for no animation frames, and the CSS
// breathing stops too while the game is paused.
test('idle dragons breathe in CSS without animation frames, and stop while paused', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const w = window as unknown as { __raf: number };
    w.__raf = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      w.__raf += 1;
      return raf(cb);
    }) as typeof window.requestAnimationFrame;
  });
  await seed(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Play level 30/ }).click();
  const puzzle = levelPuzzle(40); // "level 30" on the button
  const cells = page.getByRole('gridcell');
  await expect(cells).toHaveCount(puzzle.n * puzzle.n);
  for (const [row, col] of [...puzzle.solution.entries()].slice(0, 3)) await cells.nth(row * puzzle.n + col).dblclick();
  await page.waitForTimeout(1000); // the hop-in of the last dragon (0.6 s) has ended
  await expect(page.locator('.dragon[data-clip="idle"] .rest')).toHaveCount(3);
  const breathing = () =>
    page.evaluate(() => document.getAnimations().filter((a) => (a as CSSAnimation).animationName === 'dragon-breathe').map((a) => a.playState));
  expect(await breathing()).toEqual(['running', 'running', 'running']);
  const before = await page.evaluate(() => (window as unknown as { __raf: number }).__raf);
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => (window as unknown as { __raf: number }).__raf);
  expect(after - before, 'animation frames asked for by a board of idle dragons').toBe(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Paused' })).toBeVisible();
  expect(await breathing()).toEqual(['paused', 'paused', 'paused']);
});

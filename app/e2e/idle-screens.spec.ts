import { expect, test, type Page } from '@playwright/test';
import { IDLE_BREATH_MS } from '../src/brand/breath';

// The idle rule of idle-motion.spec.ts off the board: Home (the two dragons, their clips, the ambient sprites and the
// button glow), the paused clock and the coach's egg all keep still after IDLE_BREATH_MS without a touch, key or pointer,
// so a screen left on asks the browser for no frames, and one tap starts them again.
test.use({ serviceWorkers: 'block' });

const ZERO = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
const SAVE = { unlocked: 40, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: ZERO, progressUpdatedAt: 0, syncedStats: ZERO, campaignVersion: 3 };

/** Counts requestAnimationFrame calls, and seeds a save that has seen the lessons unless `firstRun`. */
async function start(page: Page, firstRun = false): Promise<void> {
  await page.setViewportSize({ width: 393, height: 759 });
  await page.addInitScript(
    ([save, fresh]) => {
      const w = window as unknown as { __frames: number };
      w.__frames = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => (w.__frames++, raf(cb));
      if (fresh) return;
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    },
    [SAVE, firstRun] as const,
  );
  await page.goto('/');
}

/** Every running CSS animation that never ends, as "name on target". */
const loops = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity)
      .map((a) => `${a.animationName} on ${((a.effect as KeyframeEffect).target as Element).className}`),
  );

/** The frames asked for during `ms`. */
const framesDuring = async (page: Page, ms: number): Promise<number> => {
  const count = (): Promise<number> => page.evaluate(() => (window as unknown as { __frames: number }).__frames);
  const before = await count();
  await page.waitForTimeout(ms);
  return (await count()) - before;
};

/** Checks that `name` loops now, waits for the page to go still, checks that nothing loops and no frame is asked for, then taps once and checks that `name` loops again. */
async function stillThenTap(page: Page, name: string, tapOn: string): Promise<void> {
  await expect.poll(async () => (await loops(page)).some((l) => l.startsWith(`${name} `))).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-still', '1', { timeout: IDLE_BREATH_MS + 2000 });
  expect(await loops(page), 'loops still running').toEqual([]);
  expect(await framesDuring(page, 1500), 'animation frames asked for').toBe(0);
  // One tap on a spot that does nothing.
  const box = await page.locator(tapOn).first().boundingBox();
  if (!box) throw new Error(`no ${tapOn}`);
  await page.mouse.click(box.x + 2, box.y + 2);
  await expect(page.locator('html')).not.toHaveAttribute('data-still');
  expect((await loops(page)).some((l) => l.startsWith(`${name} `)), `${name} runs again`).toBe(true);
}

test(`Home keeps still after ${IDLE_BREATH_MS / 1000} s without a touch, and one tap starts it again`, async ({ page }) => {
  await start(page);
  await expect(page.locator('.hero-char')).toHaveCount(2);
  await stillThenTap(page, 'hero-breathe', '.home-title');
});

test(`the paused clock stops blinking after ${IDLE_BREATH_MS / 1000} s without a touch, and one tap starts it again`, async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: /^Play level/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.getByRole('gridcell').nth(0).click(); // the clock starts with the first move
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.hud .time.paused')).toBeVisible();
  await stillThenTap(page, 'pauseblink', '.hud-title');
  await expect(page.locator('.pause-cover')).toBeVisible();
});

test(`the coach egg stops wobbling after ${IDLE_BREATH_MS / 1000} s without a touch, and one tap starts it again`, async ({ page }) => {
  await start(page, true);
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.locator('.coach-text')).toContainText('Every row and every column');
  await stillThenTap(page, 'egg-wobble', '.hud-title');
});

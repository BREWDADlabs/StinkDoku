import { expect, test } from '@playwright/test';

// The dozing dragon on the offline Play a friend screen must not push its buttons off a small phone or either Duo screen:
// Try again and Play a level stay wholly on the screen, light and dark.
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };
const SIZES = [
  { name: '320x568', w: 320, h: 568 },
  { name: 'iPhone SE', w: 375, h: 667 },
  { name: 'Duo outer', w: 466, h: 678 },
  { name: 'Duo inner upright', w: 669, h: 951 },
  { name: 'Duo inner on its side', w: 951, h: 669 },
];
for (const size of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${size.name} ${theme}: offline Play a friend shows the dozing dragon and keeps both buttons on the screen`, async ({ page, context }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((save) => {
        localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
        localStorage.setItem('stinky-seen-how', '1');
        localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
      }, SAVE);
      await page.goto('/');
      await page.waitForTimeout(800);
      await context.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.getByRole('button', { name: /Play a friend/ }).first().click();
      const picture = page.locator('img.ui-art-offline');
      await expect(picture).toBeVisible();
      await page.waitForTimeout(500);
      for (const name of ['Try again', 'Play a level']) {
        const box = (await page.getByRole('button', { name }).boundingBox()) as { x: number; y: number; width: number; height: number };
        expect(box.y + box.height, `${name} is above the bottom of the screen`).toBeLessThanOrEqual(size.h);
        expect(box.x + box.width, `${name} is inside the width`).toBeLessThanOrEqual(size.w);
      }
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), 'no scrolling').toBe(true);
    });
  }
}

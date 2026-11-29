import { expect, test } from '@playwright/test';

// The app under reduced motion, large text and forced colors. Nothing overflows the width, the board stays
// whole, and a screenshot of each is kept with the test's output (test-results/).
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };
const VARIANTS = [
  { name: 'reduced-motion', media: { reducedMotion: 'reduce' as const }, extras: {} },
  { name: 'large-text', media: {}, extras: { prefs: { tool: 'tap', leftHanded: false, textSize: 'large', motion: 'system', volume: 1, relaxed: false } } },
  { name: 'forced-colors', media: { forcedColors: 'active' as const }, extras: {} },
];

for (const v of VARIANTS) {
  test(`${v.name}: home and a board fit the screen`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia(v.media);
    await page.addInitScript(([save, extras]) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'], ...extras }));
    }, [SAVE, v.extras] as const);
    await page.goto('/');
    const play = page.getByRole('button', { name: /Play level 2/ });
    await expect(play).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${v.name}-home.png`) });
    await play.click();
    const grid = page.getByRole('grid');
    await expect(grid).toBeVisible();
    const box = await grid.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 376).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${v.name}-board.png`) });
  });
}

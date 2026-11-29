import { expect, test } from '@playwright/test';
import { SIZES } from './sizes';

// The game on real screen sizes, light and dark. At each size the board is fully visible with no scrolling, the
// tools are inside the screen, nothing overlaps the board, and a screenshot is kept with the test's output
// (test-results/).
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

for (const theme of ['light', 'dark'] as const) {
  for (const size of SIZES) {
    test(`${size.name} ${theme}: the board and tools fit`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((save) => {
        localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
        localStorage.setItem('stinky-seen-how', '1');
        localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
      }, SAVE);
      await page.goto('/');
      await page.getByRole('button', { name: /Play level 2/ }).click();
      const grid = page.getByRole('grid');
      await expect(grid).toBeVisible();
      await page.waitForTimeout(300);
      const box = await grid.boundingBox();
      expect(box).not.toBeNull();
      const b = box as { x: number; y: number; width: number; height: number };
      expect(b.x, 'board left edge').toBeGreaterThanOrEqual(0);
      expect(b.y, 'board top edge').toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, 'board right edge').toBeLessThanOrEqual(size.w);
      expect(b.y + b.height, 'board bottom edge').toBeLessThanOrEqual(size.h);
      const tools = await page.getByRole('toolbar').boundingBox();
      expect(tools, 'tools').not.toBeNull();
      const t = tools as { x: number; y: number; width: number; height: number };
      expect(t.y + t.height, 'tools inside the screen').toBeLessThanOrEqual(size.h);
      expect(t.x + t.width, 'tools inside the width').toBeLessThanOrEqual(size.w);
      const overlap = !(t.y >= b.y + b.height - 1 || t.y + t.height <= b.y + 1 || t.x >= b.x + b.width - 1 || t.x + t.width <= b.x + 1);
      expect(overlap, 'the tools do not cover the board').toBe(false);
      const scrolls = await page.evaluate(() => ({ x: document.documentElement.scrollWidth > window.innerWidth + 1, y: document.documentElement.scrollHeight > window.innerHeight + 1 }));
      expect(scrolls, 'no scrolling needed').toEqual({ x: false, y: false });
      await page.screenshot({ path: test.info().outputPath(`${size.name}-${theme}.png`) });
    });
  }
}

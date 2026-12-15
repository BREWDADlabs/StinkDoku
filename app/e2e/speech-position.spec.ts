import { expect, test } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

// A dragon's mistake line sits under the board, not over its cells: the player is looking at the board.
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };
const SIZES = [
  { name: 'small phone', w: 375, h: 667 },
  { name: 'large phone', w: 430, h: 932 },
  { name: 'Duo outer', w: 466, h: 678 },
  { name: 'Duo inner upright', w: 669, h: 951 },
];
// A screen on its side: the board is on the left and the panel on the right; the line goes in the panel, so no cell is covered.
const SIDE = [
  { name: 'Duo inner on its side', w: 951, h: 669 },
  { name: 'tablet on its side', w: 1024, h: 768 },
];
for (const size of SIDE) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${size.name} ${theme}: a mistake line is beside the board, in the panel, covering no cell`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((save) => {
        localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
        localStorage.setItem('stinky-seen-how', '1');
        localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
      }, SAVE);
      await page.goto('/');
      await page.getByRole('button', { name: /Play level 2/ }).click();
      const puzzle = levelPuzzle(12);
      await page.getByRole('gridcell').nth(puzzle.solution[0] === 0 ? 1 : 0).dblclick();
      const bubble = page.locator('.speech');
      await expect(bubble).toBeVisible();
      await page.waitForTimeout(400);
      const board = (await page.getByRole('grid').boundingBox()) as { x: number; y: number; width: number; height: number };
      const line = (await bubble.boundingBox()) as { x: number; y: number; width: number; height: number };
      expect(line.x, 'the line starts beside the board, not over it').toBeGreaterThanOrEqual(board.x + board.width - 4);
      expect(line.x + line.width, 'and stays on the screen').toBeLessThanOrEqual(size.w + 1);
      expect(line.y + line.height).toBeLessThanOrEqual(size.h + 1);
    });
  }
}
for (const size of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${size.name} ${theme}: a mistake line does not cover the board`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((save) => {
        localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
        localStorage.setItem('stinky-seen-how', '1');
        localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
      }, SAVE);
      await page.goto('/');
      await page.getByRole('button', { name: /Play level 2/ }).click();
      const cells = page.getByRole('gridcell');
      const puzzle = levelPuzzle(12);
      const wrongCol = puzzle.solution[0] === 0 ? 1 : 0;
      await cells.nth(wrongCol).dblclick();
      const bubble = page.locator('.speech');
      await expect(bubble).toBeVisible();
      await page.waitForTimeout(400);
      const board = await page.getByRole('grid').boundingBox();
      const line = await bubble.boundingBox();
      expect(board && line).toBeTruthy();
      // At most the board's own frame (a few pixels) may lie under the line.
      expect((line as { y: number }).y, 'the line starts under the board').toBeGreaterThanOrEqual((board as { y: number; height: number }).y + (board as { height: number }).height - 12);
    });
  }
}

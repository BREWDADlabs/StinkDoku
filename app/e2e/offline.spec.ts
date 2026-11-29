import { expect, test } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

// Solo play never needs the network: load the app, go offline, win level 1, see the win, and find the saved win again
// after a reload once back online. (A reload while still offline needs the service worker: sw.spec.ts covers that.)
const PUZZLE = levelPuzzle(1);

test('load, go offline, win a level, reload', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByRole('gridcell')).toHaveCount(PUZZLE.n * PUZZLE.n);

  await context.setOffline(true);
  const cells = page.getByRole('gridcell');
  for (const [row, col] of PUZZLE.solution.entries()) await cells.nth(row * PUZZLE.n + col).dblclick();

  await expect(page.getByText(/Tutorial 1|flame|tucked in|on fire/i).first()).toBeVisible({ timeout: 10_000 });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('stinky-dragons-v2') ?? '{}'));
  expect(saved.levels?.['1']?.done).toBe(true);
  expect(saved.unlocked).toBeGreaterThanOrEqual(2);

  await context.setOffline(false);
  await page.reload();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('stinky-dragons-v2') ?? '{}'));
  expect(after.levels?.['1']?.done).toBe(true);
  await expect(page.getByRole('button', { name: 'Play tutorial 2' })).toBeVisible();
});

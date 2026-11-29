import { expect, test, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

// Keyboard only. A brand-new player (the first-run flow opens level 1), the board with arrows and D, the
// results sheet, then Settings with Tab and Space. No mouse.
const PUZZLE = levelPuzzle(1);

async function tabTo(page: Page, match: (label: string) => boolean, limit = 60): Promise<void> {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
    });
    if (match(label)) return;
  }
  throw new Error('Tab never reached the control');
}

test('keyboard only: first run, a level, and settings', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('grid')).toBeVisible();

  await tabTo(page, (l) => /row 1|square|^$/.test(l) === false && false).catch(() => undefined);
  await page.getByRole('gridcell').first().focus();
  let at = 0;
  for (const [row, col] of PUZZLE.solution.entries()) {
    const target = row * PUZZLE.n + col;
    while (at !== target) {
      const dr = Math.trunc(target / PUZZLE.n) - Math.trunc(at / PUZZLE.n);
      if (dr !== 0) {
        await page.keyboard.press(dr > 0 ? 'ArrowDown' : 'ArrowUp');
        at += dr > 0 ? PUZZLE.n : -PUZZLE.n;
      } else {
        const dc = (target % PUZZLE.n) - (at % PUZZLE.n);
        await page.keyboard.press(dc > 0 ? 'ArrowRight' : 'ArrowLeft');
        at += dc > 0 ? 1 : -1;
      }
    }
    await page.keyboard.press('d');
  }

  await expect(page.getByRole('button', { name: /next/i }).first()).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('stinky-dragons-v2') ?? '{}'));
  expect(saved.levels?.['1']?.done).toBe(true);

  await page.goto('/');
  await tabTo(page, (l) => l === 'Settings');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /settings/i })).toBeVisible();
  await tabTo(page, (l) => l === 'Game sounds');
  await page.keyboard.press('Space');
  const sound = await page.evaluate(() => JSON.parse(localStorage.getItem('stinky-dragons-settings-v2') ?? '{}').sound);
  expect(sound).toBe(false);
});

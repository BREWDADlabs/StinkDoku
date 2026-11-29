import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

test.use({ serviceWorkers: 'block' });

// A milestone win (every 25th level) opens with a dragon that flies in and lands; the landing starts the picture
// reveal.
const LEVEL = 35; // "level 25": a milestone (every 25th), so a dragon flies in and lands
const SAVE = { unlocked: LEVEL, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

test('a milestone win: one of the dragons that has the win clips flies in', async ({ page }) => {
  const manifest = JSON.parse(readFileSync('app/static/scenes/manifest.json', 'utf8')) as { scenes: { id: string }[] };
  await page.route('**/scenes/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop() as string;
    if (file === 'manifest.json') return route.fulfill({ json: { ...manifest, scenes: manifest.scenes.filter((s) => s.id === 'jungle-glade') } });
    return /^[a-z0-9-]+\.webp$/.test(file) ? route.fulfill({ path: `app/static/scenes/${file}` }) : route.fulfill({ status: 404 });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript((save) => {
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, SAVE);
  await page.goto('/');
  const puzzle = levelPuzzle(LEVEL);
  await page.getByRole('button', { name: /Play level 25/ }).click();
  const cells = page.getByRole('gridcell');
  await expect(cells).toHaveCount(puzzle.n * puzzle.n);
  for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
  // The performer is one of the nine dragons (all have the win clips); its sprite sheet shows which.
  const sprite = page.locator('.win-fx .anim-layer').first();
  await expect.poll(() => sprite.evaluate((el) => (el as HTMLElement).style.backgroundImage)).toMatch(/dragon-0[1-9]-[a-z-]+_(cheer|fly-in|sit-down)\.webp/);
  // The landing starts the picture, and the Skip button is there while the tiles turn.
  await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible({ timeout: 20_000 });
});

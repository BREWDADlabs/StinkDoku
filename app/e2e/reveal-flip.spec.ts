import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

test.use({ serviceWorkers: 'block' });

// The picture reveal must be SEEN turning: right after a win most tiles are still face-up, and later they are turned.
// (Tiles drawn already turned would make the picture just appear.)
const LEVEL = 12; // "level 2": not a milestone, so there is no kicking dragon, just the turning tiles
const SAVE = { unlocked: LEVEL, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

test('after a win the tiles turn over one by one, they do not just show the picture', async ({ page }) => {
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
  await page.getByRole('button', { name: /Play level 2/ }).click();
  const cells = page.getByRole('gridcell');
  await expect(cells).toHaveCount(puzzle.n * puzzle.n);
  for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
  await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
  // Count the tiles that are turned (their card rotated about Y: m11 is -1 at 180 degrees) over the first second.
  const turned = () => page.locator('.rv-card').evaluateAll((cards) => cards.filter((c) => new DOMMatrix(getComputedStyle(c).transform).m11 < -0.9).length);
  const total = await page.locator('.rv-card').count();
  const samples: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    samples.push(await turned());
    await page.waitForTimeout(120);
  }
  expect(samples[0], `at the start most tiles are still face-up (turned: ${samples.join(', ')} of ${total})`).toBeLessThan(total * 0.5);
  expect(Math.max(...samples), `some tiles do turn while we watch (turned: ${samples.join(', ')} of ${total})`).toBeGreaterThan(0);
});

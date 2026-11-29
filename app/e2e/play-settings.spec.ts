import { expect, test } from '@playwright/test';

// Settings is one tap from inside a game, next to the Home button, and Back returns to the game.
test.use({ serviceWorkers: 'block' });
const LEVEL = 12; // "level 2"
const SAVE = { unlocked: LEVEL, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

for (const width of [375, 320]) {
  test(`a game has a Settings button next to Home, and Back returns to the game (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    }, SAVE);
    await page.goto('/');
    await page.getByRole('button', { name: /Play level 2/ }).click();
    await expect(page.locator('[data-screen="play"]')).toBeVisible();
    const settings = page.locator('[data-screen="play"]').getByRole('button', { name: 'Settings', exact: true });
    const home = page.locator('[data-screen="play"]').getByRole('button', { name: 'Home', exact: true });
    await expect(settings).toBeVisible();
    const [s, h] = await Promise.all([settings.boundingBox(), home.boundingBox()]);
    expect(s!.x + s!.width, `settings ${JSON.stringify(s)} home ${JSON.stringify(h)}`).toBeLessThanOrEqual(h!.x + 0.5); // beside Home, not over it
    expect(s!.x).toBeGreaterThan(width / 2); // on the right, clear of the level title
    await settings.click();
    await expect(page.locator('[data-screen="settings"]')).toBeVisible();
    await page.getByRole('button', { name: /back/i }).first().click();
    await expect(page.locator('[data-screen="play"]')).toBeVisible();
  });
}

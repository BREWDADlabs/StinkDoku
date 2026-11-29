import { expect, test } from '@playwright/test';
import { mockFriends, newWorld, openFriends } from './friendsKit';

// A dragon makes a library move on the Friends screen (wave). The move comes only from a dragon that has it; any other
// dragon would idle, so the screen is never empty either way.
test.use({ serviceWorkers: 'block' });

test('the Friends screen has a dragon that waves', async ({ page }) => {
  await mockFriends(page, newWorld());
  await page.addInitScript(() => {
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  });
  await page.goto('/#/');
  await openFriends(page);
  const dragon = page.locator('.performer .dragon').first();
  await expect(dragon).toBeVisible();
  await expect(dragon).toHaveAttribute('data-state', 'clip:wave');
  await expect(dragon).toHaveAttribute('data-clip', 'wave'); // a dragon that has the wave plays it (others would idle)
});

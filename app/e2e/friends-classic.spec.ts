import { expect, test, type Page } from '@playwright/test';
import { mockFriends, newWorld, openFriends } from './friendsKit';

// Friends Live is a tester-menu switch and is OFF by default. With it off the app shows the
// classic Friends screen (a friend code, a challenge button per friend), no privacy switches, no online dots, and no
// live socket. Turning the switch on (the 7-tap tester menu) shows the live screen.
test.use({ serviceWorkers: 'block' });

async function start(page: Page, live: boolean): Promise<ReturnType<typeof newWorld>> {
  const world = newWorld();
  await mockFriends(page, world);
  await page.addInitScript((on) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    if (on) localStorage.setItem('stinky-friends-live', '1');
  }, live);
  await page.goto('/#/');
  return world;
}

test('switch off (the default): the classic Friends screen, no privacy switches, no online dots', async ({ page }) => {
  const sockets: string[] = [];
  page.on('websocket', (ws) => sockets.push(ws.url()));
  await start(page, false);
  await openFriends(page);
  await expect(page.getByText('Your friend code', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show friends when I’m online' })).toHaveCount(0);
  await expect(page.locator('.presence')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Challenge / }).first()).toBeEnabled();
  expect(sockets).toEqual([]);
});

test('switch on: the live Friends screen with the privacy switches', async ({ page }) => {
  await start(page, true);
  await openFriends(page);
  await expect(page.getByRole('switch', { name: 'Show friends when I’m online' })).toBeVisible();
});

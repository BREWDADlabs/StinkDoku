import { expect, test, type Page } from '@playwright/test';
import { FRIENDS, mockFriends, newWorld, openFriends, openWaiting, smallTargets, widths, type World } from './friendsKit';
import { SIZES } from './sizes';

// The Friends screen, the invitation sheet and the challenger's waiting screen in a real browser, with the
// server played by the test (friendsKit.ts). The sheet and the waiting screen must fit every screen size with
// nothing sticking out sideways, and everything that can be tapped is at least 44 px.
async function start(page: Page, world: World): Promise<void> {
  await mockFriends(page, world);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return; // once: a reload keeps what the app stored
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-friends-live', '1'); // Friends Live is a tester-menu switch, off by default
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  });
  await page.goto('/#/');
}

for (const size of SIZES) {
  test(`${size.name}: the invitation sheet and the waiting screen fit, nothing sticks out sideways`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    const world = newWorld();
    world.invites = [{ roomCode: 'DEF567', fromNickname: 'Marshmallow Thunderclaw 88' }];
    await start(page, world);
    await openFriends(page);

    const sheet = page.getByRole('dialog');
    await expect(sheet).toContainText('Marshmallow Thunderclaw 88 wants to race you!');
    const s = await widths(page, '.sheet');
    expect(s.page, 'sheet: the page does not scroll sideways').toBeLessThanOrEqual(s.viewport);
    expect(s.scroll, 'sheet: nothing wider than the sheet').toBeLessThanOrEqual(s.client);
    expect(s.right, 'sheet: inside the screen').toBeLessThanOrEqual(s.viewport + 0.5);
    for (const name of ['Join', 'Not now']) await expect(sheet.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    await sheet.getByRole('button', { name: 'Not now' }).click();
    await expect(sheet).toHaveCount(0);

    await openWaiting(page);
    const w = await widths(page, 'main.screen-h2h');
    expect(w.page, 'waiting: the page does not scroll sideways').toBeLessThanOrEqual(w.viewport);
    expect(w.scroll, 'waiting: nothing wider than the screen').toBeLessThanOrEqual(w.client);
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
  });
}

test('tap targets on Friends, the sheet and the waiting screen are at least 44 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const world = newWorld();
  world.invites = [{ roomCode: 'DEF567', fromNickname: 'Zippy Emberpuff 12' }];
  await start(page, world);
  await openFriends(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  const problems = await smallTargets(page, 'sheet');
  await page.getByRole('dialog').getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  problems.push(...(await smallTargets(page, 'friends')));
  await openWaiting(page);
  problems.push(...(await smallTargets(page, 'waiting')));
  expect(problems).toEqual([]);
});

test('Friends: dots and words, the order, the disabled swords with their reason, the switches and the one-time note', async ({ page }) => {
  const world = newWorld();
  await start(page, world);
  await openFriends(page);

  // Online and in a match first, then by name; a dot and the words only for those two.
  await expect(page.locator('[data-friend] .list-row-label')).toHaveText(['Marshmallow Thunderclaw 88', 'Zippy Emberpuff 12', 'Mossy Gigglescale 31', 'Sleepy Zapwing 07']);
  await expect(page.locator(`[data-friend="${FRIENDS[0]?.id}"] .presence`)).toHaveText('Online');
  await expect(page.locator(`[data-friend="${FRIENDS[1]?.id}"] .presence`)).toHaveText('In a match');
  await expect(page.locator('.presence')).toHaveCount(2);

  // The swords button that cannot be used says why, to a screen reader and on a tap.
  const off = page.getByRole('button', { name: 'Challenge Sleepy Zapwing 07' });
  await expect(off).toHaveAttribute('aria-disabled', 'true');
  await expect(off).toHaveAccessibleDescription('Sleepy Zapwing 07 is not taking challenges');
  await off.click({ force: true }); // Playwright will not click what says it is disabled; a finger can
  await expect(page.locator('.toast')).toHaveText('Sleepy Zapwing 07 is not taking challenges');
  const busy = page.getByRole('button', { name: 'Challenge Marshmallow Thunderclaw 88' });
  await expect(busy).toHaveAccessibleDescription('Marshmallow Thunderclaw 88 is in a match');
  expect(world.calls).not.toContain('POST /h2h/challenge');

  // The switches: off and on by default, saved through the privacy route.
  const show = page.getByRole('switch', { name: 'Show friends when I’m online' });
  const allow = page.getByRole('switch', { name: 'Let friends challenge me' });
  await expect(show).toHaveAttribute('aria-checked', 'false');
  await expect(allow).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-note="privacy"]')).toBeVisible();
  await show.click();
  await expect(show).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => world.privacy.showOnline).toBe(true);

  // Settings shows the same switches with the stored values, and the note is not shown a second time.
  await page.goto('/#/');
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  const group = page.getByRole('region', { name: 'Friends and privacy' });
  await expect(group.getByRole('switch', { name: 'Show friends when I’m online' })).toHaveAttribute('aria-checked', 'true');
  await group.getByRole('switch', { name: 'Let friends challenge me' }).click();
  await expect.poll(() => world.privacy.allowChallenges).toBe(false);
  await page.goto('/#/');
  await page.reload();
  await openFriends(page);
  await expect(page.getByRole('switch', { name: 'Let friends challenge me' })).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-note="privacy"]')).toHaveCount(0);
  expect(world.calls.filter((c) => c === 'GET /friends')).toHaveLength(2); // one load per open of the screen
});

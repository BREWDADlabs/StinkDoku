import { expect, test, type Page } from '@playwright/test';

// A friend challenge from end to end, two browsers against the local Worker (npm run e2e starts its own Worker for it; by hand: npm run db:local, npm run app:build, npm run dev, then
// npx playwright test invite; E2E_URL=http://127.0.0.1:8787 points it at a Worker of your own): B is in the middle of a level, A challenges B from
// Friends, B's pop-up appears, B joins, the room starts by itself, A forfeits, and B is back on the level behind
// "Welcome back" with the same marks. The full two-client failure suite is in app/e2e/challenge*.spec.ts.
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

async function open(page: Page): Promise<void> {
  await page.addInitScript((save) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-friends-live', '1'); // Friends Live is a tester-menu switch, off by default
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, SAVE);
  await page.goto('/#/');
}

/** Opens Friends (which registers the device and opens its live socket) and returns this player's friend code. */
async function friendCode(page: Page): Promise<string> {
  await page.getByRole('button', { name: /Play a friend/i }).first().click();
  await page.getByRole('button', { name: 'Friends and challenges' }).click();
  await expect(page.locator('.friend-code')).toBeVisible();
  return ((await page.locator('.friend-code').textContent()) ?? '').replace(/\s/g, '');
}

const cellLabels = (page: Page) => page.getByRole('gridcell').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('aria-label')?.replace(', hinted square, scratch it out', '').replace(', hinted square', '') ?? null));

test('a friend challenge: pop-up, join, the room starts by itself, and the level comes back', async ({ browser }) => {
  test.skip(!process.env.E2E_URL, 'needs the local Worker: set E2E_URL=http://127.0.0.1:8787 (see the comment above)');
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await open(a);
  await open(b);
  await friendCode(a);
  const codeB = await friendCode(b);

  // A asks B to be friends and B accepts (a friend is a request until the other player agrees).
  await a.getByRole('textbox', { name: 'Friend code' }).fill(codeB);
  await a.getByRole('button', { name: 'Add friend' }).click();
  await b.goto('/#/');
  await b.reload();
  await friendCode(b); // opens Friends again, which lists the request
  await b.getByRole('button', { name: /^Accept / }).click();

  // B goes back to a level and scratches three squares.
  await b.goto('/#/');
  await b.reload();
  await b.getByRole('button', { name: /Play|Continue|Level/i }).first().click();
  await expect(b.getByRole('grid')).toBeVisible();
  for (const i of [1, 2, 8]) await b.getByRole('gridcell').nth(i).click();
  const before = await cellLabels(b);

  // A challenges B (A's Friends list is read again, now with B in it).
  await a.goto('/#/');
  await a.reload();
  await friendCode(a);
  await a.getByRole('button', { name: /^Challenge / }).first().click();
  await expect(a.getByText(/^Challenge sent to /)).toBeVisible();
  await expect(a.locator('.code-display')).toHaveCount(0); // no room code for a friend challenge

  // B's pop-up, and Join.
  const sheet = b.getByRole('dialog');
  await expect(sheet).toContainText('wants to race you!', { timeout: 15_000 });
  await expect(a.getByText(/is looking at your challenge\.$/)).toHaveCount(0); // B is hidden by default: nothing is told
  await sheet.getByRole('button', { name: 'Join' }).click();

  // No Ready button: the room starts when both are in it.
  await expect(a.getByRole('gridcell')).toHaveCount(81, { timeout: 20_000 });
  await expect(b.getByRole('gridcell')).toHaveCount(81, { timeout: 20_000 });

  await a.getByRole('button', { name: 'Forfeit' }).first().click();
  await a.getByRole('button', { name: 'Forfeit' }).last().click();
  await expect(b.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await b.getByRole('button', { name: 'Leave' }).click();

  // B's level is back, held until the tap, with the same marks.
  const cover = b.getByRole('button', { name: 'Welcome back, tap to carry on' });
  await expect(cover).toBeVisible();
  await cover.click();
  expect(await cellLabels(b)).toEqual(before);
  expect(await b.evaluate(() => localStorage.getItem('stinky-dragons-parked-v1'))).toBeNull();

  // A is back where the challenge was sent from.
  await a.getByRole('button', { name: 'Leave' }).click();
  await expect(a.getByRole('heading', { name: 'Friends' })).toBeVisible();
});

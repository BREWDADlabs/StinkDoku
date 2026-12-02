import { expect, test, type Page } from '@playwright/test';
import { dailySize } from '../src/core/daily';
import { bothPlaying, cellLabels, challenge, clockSeconds, closeAll, connected, forfeit, friends, load, nextResponse, openFriends, parkedText, playALittle, POLL_SERVER, popUp, savedLevel, setPrivacy, solveBoard } from './challengeKit';

// Cases 10 and 13 of the two-client failure suite: a friend who is in a Daily Race is never interrupted, and with the live socket refused
// (a second local Worker with LIVE_MODE=poll) a challenge still gets through by fallback polling.

/** Starts today's Daily Race and waits for its board. */
async function startRace(page: Page): Promise<void> {
  await load(page);
  await page.getByRole('button', { name: 'Play today’s daily' }).click();
  await page.getByRole('button', { name: 'Start Daily Race' }).click();
  await page.getByRole('button', { name: 'I’m ready' }).click();
  const n = dailySize(new Date().toISOString().slice(0, 10)); // today's size follows the weekday (UTC), not always 6
  await expect(page.getByRole('gridcell')).toHaveCount(n * n);
}

/** How far the race clock on screen is ahead of this machine's clock, in seconds. It stays put while the race runs. */
const clockLead = async (page: Page): Promise<number> => (await clockSeconds(page)) - Date.now() / 1000;

/** Watches the race for a while: no pop-up, no pause, and the clock keeps step with real time. */
async function raceUndisturbed(page: Page, lead: number, forMs: number): Promise<void> {
  const until = Date.now() + forMs;
  while (Date.now() < until) {
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.pause-cover')).toHaveCount(0);
    expect(Math.abs((await clockLead(page)) - lead), 'the race clock has no gap').toBeLessThan(1.5);
    await page.waitForTimeout(500); // the next look at the clock
  }
}

test('10. B in a Daily Race: no pop-up, the race clock keeps running, and the pop-up appears after the result is closed', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await friends(browser, request);
  await setPrivacy(request, b, { showOnline: true }); // so that A is told why there is no answer yet
  await startRace(b.page);
  await connected(b);
  const lead = await clockLead(b.page);

  const deferred = nextResponse(b.page, 'POST', /\/defer$/);
  await openFriends(a);
  await challenge(a, b);
  expect(await (await deferred).json()).toEqual({ state: 'deferred' });
  await expect(a.page.getByText(`${b.nickname} is in a match. They will see it after.`)).toBeVisible();
  await raceUndisturbed(b.page, lead, 5000);
  expect(b.calls.filter((call) => /\/(shown|defer)$/.test(call)).map((call) => call.replace(/\/[A-Z0-9]{6}\//, '/:code/'))).toEqual(['POST /friends/challenges/:code/defer']);
  expect(await parkedText(b.page), 'nothing was set aside').toBeNull();

  // B finishes the race (after 16 s on the race clock, so the time is not held for review).
  await expect.poll(() => clockSeconds(b.page), { timeout: 30_000 }).toBeGreaterThanOrEqual(16);
  expect(Math.abs((await clockLead(b.page)) - lead), 'the race clock has no gap').toBeLessThan(1.5);
  const cells = b.page.getByRole('gridcell');
  for (const index of solveBoard(await cellLabels(b.page))) await cells.nth(index).dblclick();
  const result = b.page.getByRole('dialog');
  await expect(result).toContainText('Race complete!', { timeout: 15_000 });
  await expect(result).toHaveCount(1); // the result alone: the challenge still waits
  await expect(result).not.toContainText('wants to race you!');

  await result.getByRole('button', { name: 'Back to daily' }).click();
  const sheet = await popUp(b.page, a);
  await expect(a.page.getByText(`${b.nickname} is looking at your challenge.`)).toBeVisible();
  await sheet.getByRole('button', { name: 'Join' }).click();
  await bothPlaying(a.page, b.page);
  await closeAll(a, b);
});

test('13. socket refused (LIVE_MODE=poll): challenge, pop-up and match complete through fallback polling', async ({ browser, request }) => {
  test.setTimeout(180_000);
  const [a, b] = await friends(browser, request, POLL_SERVER);
  await playALittle(b);
  const labels = await cellLabels(b.page);
  // B leaves the level where it is and opens Friends, the screen that asks for challenges while the socket is down.
  await b.page.getByRole('button', { name: 'Home' }).click();
  await b.page.getByRole('button', { name: /Play a friend/i }).first().click();
  await b.page.getByRole('button', { name: 'Friends and challenges' }).click();
  await expect(b.page.locator('.friend-code')).toBeVisible();
  const saved = await savedLevel(b.page);

  await openFriends(a);
  await challenge(a, b);
  const sheet = await popUp(b.page, a, 60_000); // the first poll comes 30 s after the screen opened
  await sheet.getByRole('button', { name: 'Join' }).click();
  await bothPlaying(a.page, b.page);
  expect(await parkedText(b.page)).not.toBeNull();
  await forfeit(a.page);
  await expect(b.page.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await b.page.getByRole('button', { name: 'Leave' }).click();

  // B is back on Friends, where the pop-up found them, and nothing is left parked. The level was left through the
  // Home button before the challenge, so it is opened from Home again, which reads it from the normal save as always.
  await expect(b.page.getByRole('heading', { name: 'Friends' })).toBeVisible();
  await expect.poll(() => parkedText(b.page)).toBeNull();
  expect(await savedLevel(b.page), 'the normal save holds the same game').toEqual(saved);
  // Back from Friends, then from Play a friend. The level was left unfinished, so Home's big button offers to resume it.
  await b.page.getByRole('button', { name: 'Back' }).first().click();
  await b.page.getByRole('button', { name: 'Back' }).first().click();
  await b.page.getByRole('button', { name: /Resume level 2/ }).click();
  await expect(b.page.getByRole('grid')).toBeVisible();
  expect(await cellLabels(b.page)).toEqual(labels);
  await expect(b.page.getByRole('button', { name: /^Hint/ }).locator('.badge')).toHaveText('2');

  expect([a.liveSockets, b.liveSockets], 'no live socket was ever opened').toEqual([0, 0]);
  expect(b.calls).toContain('POST /live/ticket');
  expect(b.calls.filter((call) => call === 'GET /friends/challenges').length, 'the challenge was found by asking').toBeGreaterThan(0);
  await closeAll(a, b);
});

import { expect, test, type Page } from '@playwright/test';
import { backOnLevel, befriend, bothPlaying, cellLabels, challenge, closeAll, connected, COVER, forfeit, friends, newPlayer, openFriends, parkedText, playALittle, popUp, watch, type Player } from './challengeKit';
import { roomLink, type RoomLink } from './challengeNet';

// Cases 6, 7, 8 and 14 of the two-client failure suite: a connection that drops in the lobby and comes back, one that drops during the match
// and stays away, the app killed in the middle of a match, and a second tab beside the one that is in the match.
interface Setup {
  a: Player;
  b: Player;
  link: RoomLink;
  labels: (string | null)[];
}

/** B has a level under way; A has challenged and B's pop-up is open. B's room socket goes through the test. */
async function invited(a: Player, b: Player): Promise<Setup & { sheet: ReturnType<Page['getByRole']> }> {
  const link = await roomLink(b.page);
  await playALittle(b);
  await connected(b);
  const labels = await cellLabels(b.page);
  await openFriends(a);
  await challenge(a, b);
  return { a, b, link, labels, sheet: await popUp(b.page, a) };
}

async function inMatch(a: Player, b: Player): Promise<Setup> {
  const { sheet, ...setup } = await invited(a, b);
  await sheet.getByRole('button', { name: 'Join' }).click();
  await bothPlaying(a.page, b.page);
  return setup;
}

test('6. B drops as the countdown begins and returns: no match starts without B, then the countdown starts again', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  const { link, labels, sheet } = await invited(a, b);
  const dropped = link.dropOnFrame('countdown');
  await sheet.getByRole('button', { name: 'Join' }).click();
  await dropped; // B's connection went away the moment the room began its countdown

  await expect(a.page.locator('[data-wait="lostConnection"]')).toHaveText(`${b.nickname} lost connection, waiting…`);
  await a.page.waitForTimeout(3500); // longer than the 3-second countdown that was called off
  await expect(a.page.getByRole('grid')).toHaveCount(0);
  await expect(b.page.getByRole('gridcell')).toHaveCount(0);
  await expect(a.page.locator('[data-wait="lostConnection"]')).toBeVisible();

  link.restore();
  await bothPlaying(a.page, b.page);
  expect(link.attempts(), 'B came back on a new socket').toBeGreaterThan(1);
  await forfeit(a.page);
  await expect(b.page.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await b.page.getByRole('button', { name: 'Leave' }).click();
  await backOnLevel(b.page, labels, 'welcome');
  await closeAll(a, b);
});

test('7. B drops during play and stays away: A wins by the 30-second rule, and B has the level back after a reload', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await friends(browser, request);
  const { link, labels } = await inMatch(a, b);
  await b.page.evaluate(() => navigator.serviceWorker.ready); // the app can open with no network
  const text = await parkedText(b.page);

  link.drop();
  await b.context.setOffline(true);
  const droppedAt = Date.now();
  await expect(a.page.getByRole('img', { name: 'Away' })).toBeVisible({ timeout: 15_000 });

  // B opens the app again with no network: the level is back, exactly as it was set aside.
  await b.page.reload();
  expect(text).not.toBeNull();
  await backOnLevel(b.page, labels, 'welcome');

  await expect(a.page.getByText('You win!')).toBeVisible({ timeout: 60_000 });
  expect(Date.now() - droppedAt, 'not before the 30 seconds were up').toBeGreaterThan(29_000);
  expect(link.attempts(), 'the reopened app did not go back to the match').toBe(1);
  await closeAll(a, b);
});

test('8. B reloads the page mid-match (the app was killed): the level is restored from the parked key', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  const { link, labels } = await inMatch(a, b);
  expect(await parkedText(b.page)).not.toBeNull();

  await b.page.reload();
  await backOnLevel(b.page, labels, 'welcome');
  expect(link.attempts(), 'the reopened app did not go back to the match').toBe(1);
  await expect(a.page.getByRole('img', { name: 'Away' })).toBeVisible({ timeout: 15_000 }); // the match is left to the 30-second rule (case 7)
  await closeAll(a, b);
});

/** B's second tab, with its own live socket. It opens on the level under way, read from the normal save. */
async function secondTab(b: Player): Promise<Page> {
  const tab = await b.context.newPage();
  watch(b, tab);
  await tab.goto('/');
  await expect(tab.locator('main[data-screen]')).toBeVisible();
  await connected(b, 2);
  return tab;
}

test('14. B has two tabs: the second tab does not disturb the parked game of the first', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  const c = await newPlayer(browser, request);
  await befriend(request, c, b);
  await playALittle(b);
  const tab = await secondTab(b);
  const labels = await cellLabels(b.page);
  await openFriends(a);
  await challenge(a, b);
  await popUp(tab, a); // both tabs are offered the challenge
  await (await popUp(b.page, a)).getByRole('button', { name: 'Join' }).click();
  await bothPlaying(a.page, b.page);
  await expect(tab.getByRole('dialog')).toHaveCount(0); // answered in the first tab
  const text = await parkedText(b.page);
  expect(text).not.toBeNull();

  // The second tab is reloaded: it neither restores nor overwrites the first tab's game.
  await tab.reload();
  await connected(b, 3); // booted, and its live socket is up again
  await expect(tab.locator('main[data-screen]')).toBeVisible();
  await expect(tab.getByRole('button', { name: COVER })).toHaveCount(0);
  expect(await parkedText(tab)).toBe(text);

  // A third player challenges B. Only the second tab offers it (the first is in a match), and it cannot join.
  await openFriends(c);
  await challenge(c, b);
  await (await popUp(tab, c)).getByRole('button', { name: 'Join' }).click();
  await expect(tab.getByText('You are in a match in another tab')).toBeVisible();
  expect(await parkedText(tab)).toBe(text);
  expect(b.calls.filter((call) => call.endsWith('/accept')), 'only the first challenge was accepted').toHaveLength(1);
  await c.page.getByRole('button', { name: 'Cancel' }).click();
  await expect(c.page.getByRole('heading', { name: 'Friends' })).toBeVisible();

  await forfeit(a.page);
  await expect(b.page.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await b.page.getByRole('button', { name: 'Leave' }).click();
  await backOnLevel(b.page, labels, 'welcome');
  expect(await parkedText(tab)).toBeNull();
  await closeAll(a, b, c);
});

import { expect, test } from '@playwright/test';
import { backOnLevel, cellLabels, challenge, closeAll, connected, friends, nextResponse, openFriends, parkedText, playALittle, popUp } from './challengeKit';
import { holdRequest, roomLink, serverClock } from './challengeNet';

// Cases 4 and 5 of the two-client failure suite: an invitation that runs out while the pop-up is open, and a challenger who cancels while
// the friend is on the way in (once before the accept lands, once after it and before the room is reached).
test('4. the invite expires while the pop-up is open: Join says it ran out and the level is untouched', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  await a.page.clock.install(); // A's device clock is moved with the server's, to see the challenger's last line
  await playALittle(b);
  await connected(b);
  const labels = await cellLabels(b.page);
  await openFriends(a);
  await challenge(a, b);
  const sheet = await popUp(b.page, a);
  try {
    await serverClock(request, 541_000); // the invitation lives 9 minutes
    await a.page.clock.fastForward(541_000);
    await expect(a.page.getByRole('status').filter({ hasText: 'No answer. Try again later?' })).toBeVisible();
    await expect(sheet).toBeVisible(); // nothing took the pop-up away: B can still tap

    const answer = nextResponse(b.page, 'POST', /\/accept$/);
    await sheet.getByRole('button', { name: 'Join' }).click();
    const refused = await answer;
    expect(refused.status()).toBe(410);
    expect(await refused.json()).toEqual({ error: 'invite_expired', state: 'expired' });
    await expect(b.page.getByText('That challenge ran out')).toBeVisible();
    await backOnLevel(b.page, labels, 'none');
  } finally {
    await serverClock(request, 0);
  }
  await closeAll(a, b);
});

test('5a. A cancels while B is mid-join, before the accept lands: B is back on the board', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  await playALittle(b);
  await connected(b);
  const labels = await cellLabels(b.page);
  await openFriends(a);
  await challenge(a, b);
  const sheet = await popUp(b.page, a);

  const held = await holdRequest(b.page, 'POST', /\/accept$/);
  const answer = nextResponse(b.page, 'POST', /\/accept$/);
  await sheet.getByRole('button', { name: 'Join' }).click();
  await held.seen; // B has set the level aside and the accept is on its way
  expect(await parkedText(b.page)).not.toBeNull();

  const canceled = nextResponse(a.page, 'DELETE', /\/h2h\/challenge\/[A-Z0-9]+$/);
  await a.page.getByRole('button', { name: 'Cancel' }).click();
  expect((await canceled).status()).toBe(200);
  held.release();
  const refused = await answer;
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toEqual({ error: 'invite_conflict', state: 'canceled' });
  await expect(b.page.getByText(`${a.nickname} called off the challenge`)).toBeVisible();
  await backOnLevel(b.page, labels, 'none');
  await closeAll(a, b);
});

test('5b. A leaves while B is mid-join, after the accept and before the room: B is back on the board', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  const link = await roomLink(b.page);
  await playALittle(b);
  await connected(b);
  const labels = await cellLabels(b.page);
  await openFriends(a);
  await challenge(a, b);
  const sheet = await popUp(b.page, a);

  link.hold(); // B's room socket will hang while it connects
  const answer = nextResponse(b.page, 'POST', /\/accept$/);
  await sheet.getByRole('button', { name: 'Join' }).click();
  expect((await answer).status()).toBe(200);
  await expect(b.page.getByText('Getting the race ready…')).toBeVisible();
  await expect(a.page.getByText(`${b.nickname} is joining…`)).toBeVisible();

  const canceled = nextResponse(a.page, 'DELETE', /\/h2h\/challenge\/[A-Z0-9]+$/);
  await a.page.getByRole('button', { name: 'Leave' }).click();
  const late = await canceled;
  expect(late.status()).toBe(409); // too late to cancel the invitation, but the room ends because its host left
  expect(await late.json()).toEqual({ error: 'invite_conflict', state: 'accepted' });
  await expect(a.page.getByRole('heading', { name: 'Friends' })).toBeVisible();

  link.release();
  await expect(b.page.getByText('That challenge ran out')).toBeVisible({ timeout: 20_000 });
  await backOnLevel(b.page, labels, 'welcome');
  expect(link.attempts(), 'the room was tried and then given up').toBeGreaterThanOrEqual(1);
  await closeAll(a, b);
});

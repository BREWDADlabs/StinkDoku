import { expect, test } from '@playwright/test';
import { backOnLevel, befriend, cellLabels, challenge, closeAll, connected, newPlayer, nextResponse, openFriends, playALittle, popUp } from './challengeKit';
import { oldChallenge, oldCreateRoom, oldForfeit, oldJoinChallenge, oldJoinRoom, oldOpenFriends, oldPlaying, oldClientDir, oldReady, openOld, serveOldClient } from './challengeLegacy';

// Compatibility: the old client (the released v106 game) still works against the current Worker. challengeLegacy.ts
// says how the old game is put in the browser (these tests are skipped when a run does not have it). A room-code match between two old games, and a friend challenge in
// both directions between an old game and the current client. With an old game in the room there is no automatic
// start: both players get the Ready button.
test.skip(!oldClientDir(), 'needs the old game: set OLD_CLIENT_DIR to the folder that holds it');

test('v106: two old games play a room-code match against the new Worker', async ({ browser, request }) => {
  const one = await newPlayer(browser, request, undefined, serveOldClient);
  const two = await newPlayer(browser, request, undefined, serveOldClient);
  await openOld(one.page);
  await openOld(two.page);
  const code = await oldCreateRoom(one.page);
  await oldJoinRoom(two.page, code);
  await oldReady(one.page);
  await oldReady(two.page);
  await oldPlaying(one.page);
  await oldPlaying(two.page);
  await oldForfeit(one.page);
  await expect(two.page.getByRole('heading', { name: 'You win!' })).toBeVisible({ timeout: 15_000 });
  await expect(one.page.getByRole('heading', { name: 'You lost' })).toBeVisible({ timeout: 15_000 });
  // What the old game sent: its own routes and nothing of Friends Live.
  expect(one.calls).toContain('POST /h2h/rooms');
  expect([...one.calls, ...two.calls].filter((call) => call.includes('/live/'))).toEqual([]);
  await closeAll(one, two);
});

test('v106: the current client challenges an old game; the old game joins from its Friends list and both get Ready', async ({ browser, request }) => {
  const a = await newPlayer(browser, request);
  const b = await newPlayer(browser, request, undefined, serveOldClient);
  await befriend(request, a, b);
  await openOld(b.page);
  await openFriends(a);
  await challenge(a, b);

  await oldOpenFriends(b.page);
  const dismissed = nextResponse(b.page, 'DELETE', /\/friends\/challenges\/[A-Z0-9]+$/);
  await oldJoinChallenge(b.page);
  const answer = await dismissed; // the old game's "dismiss" is an accept on the new Worker
  expect(answer.status()).toBe(200);
  expect(await answer.json()).toMatchObject({ dismissed: true, state: 'accepted' });

  // No automatic start with an old game in the room: both see the lobby and its Ready button.
  const ready = a.page.getByRole('button', { name: 'I’m ready' });
  await expect(ready).toBeVisible();
  await expect(b.page.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  await a.page.waitForTimeout(3500); // longer than a countdown: nothing started by itself
  await expect(ready).toBeVisible();
  await expect(a.page.getByRole('heading', { name: 'Get ready!' })).toHaveCount(0);
  await ready.click();
  await oldReady(b.page);
  await expect(a.page.getByRole('gridcell')).toHaveCount(81, { timeout: 20_000 }); // the current app challenges at 9x9
  await oldPlaying(b.page, 81);
  await oldForfeit(b.page);
  await expect(a.page.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await expect(b.page.getByRole('heading', { name: 'You lost' })).toBeVisible({ timeout: 15_000 });
  await closeAll(a, b);
});

test('v106: an old game challenges the current client; pop-up, Join, Ready for both, and the level comes back', async ({ browser, request }) => {
  const a = await newPlayer(browser, request, undefined, serveOldClient);
  const b = await newPlayer(browser, request);
  await befriend(request, a, b);
  await playALittle(b);
  await connected(b);
  const labels = await cellLabels(b.page);
  await openOld(a.page);
  await oldOpenFriends(a.page);
  const sent = nextResponse(a.page, 'POST', /\/h2h\/challenge$/);
  await oldChallenge(a.page, b.nickname);
  expect((await sent).status()).toBe(200);
  await expect(a.page.getByRole('heading', { name: `Waiting for ${b.nickname}…` })).toBeVisible();

  await (await popUp(b.page, a)).getByRole('button', { name: 'Join' }).click();
  const ready = b.page.getByRole('button', { name: 'I’m ready' });
  await expect(ready).toBeVisible(); // the Ready button is back, because the host is an old game
  await ready.click();
  await oldReady(a.page);
  await oldPlaying(a.page);
  await expect(b.page.getByRole('gridcell')).toHaveCount(36, { timeout: 20_000 });
  await oldForfeit(a.page);
  await expect(b.page.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await b.page.getByRole('button', { name: 'Leave' }).click();
  await backOnLevel(b.page, labels, 'welcome');
  await closeAll(a, b);
});

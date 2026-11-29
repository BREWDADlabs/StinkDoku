import { expect, test } from '@playwright/test';
import { backOnLevel, bothPlaying, cellLabels, challenge, closeAll, connected, friends, nextResponse, openFriends, openHome, playALittle, popUp, setPrivacy, type Player } from './challengeKit';

// Cases 9, 11 and 12 of the two-client failure suite: what a challenger can and cannot learn. A hidden friend (the default) looks the same
// connected and offline, down to the bytes of the answers; a friend with challenges off cannot be challenged and the
// reason is given; a visible friend's dot follows their connection with no request from the watching screen.
interface View {
  entry: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  screen: string;
}

/** What A's device is given and shows: B's entry in the list, the challenge answer, and the waiting screen. */
async function challengerView(a: Player, b: Player): Promise<View> {
  const listed = nextResponse(a.page, 'GET', /\/friends$/);
  await openFriends(a);
  const list = (await (await listed).json()) as { friends: { nickname: string }[] };
  const entry = JSON.stringify(list.friends.find((friend) => friend.nickname === b.nickname));
  await expect(a.page.locator('.friend-row', { hasText: b.nickname }).locator('.presence')).toHaveCount(0);
  const sent = nextResponse(a.page, 'POST', /\/h2h\/challenge$/);
  await challenge(a, b);
  const answer = await sent;
  const headers = { ...answer.headers() };
  delete headers.date;
  const body = (await answer.text()).replace(/"roomCode":"[A-Z0-9]{6}"/, '"roomCode":"(six characters)"');
  await expect(a.page.locator('[data-wait="sent"]')).toBeVisible();
  return { entry, status: answer.status(), headers, body, screen: await a.page.locator('main[data-screen="h2h"]').innerText() };
}

test('9. hidden B: the list entry, the challenge answer and the waiting text are the same connected and offline', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  // B has never opened the app on this server: no socket, no lease.
  const offline = await challengerView(a, b);
  const canceled = nextResponse(a.page, 'DELETE', /\/h2h\/challenge\/[A-Z0-9]+$/);
  await a.page.getByRole('button', { name: 'Cancel' }).click();
  expect((await canceled).status()).toBe(200);

  await openHome(b);
  await connected(b);
  const shown = nextResponse(b.page, 'POST', /\/shown$/);
  const online = await challengerView(a, b);
  expect(online).toEqual(offline);
  expect(online.status).toBe(200);
  expect(online.body).toBe('{"roomCode":"(six characters)"}');
  expect(online.screen).toContain(`Challenge sent to ${b.nickname}.`);
  expect(online.screen).toContain('They are not in the game right now. They will see it if they open it in the next 9 minutes.');

  // B still gets the pop-up, and A is told nothing about it until B joins.
  const sheet = await popUp(b.page, a);
  expect((await shown).status()).toBe(200);
  await expect(a.page.locator('[data-wait="sent"]')).toBeVisible();
  await sheet.getByRole('button', { name: 'Join' }).click();
  await bothPlaying(a.page, b.page);
  const told = a.frames.filter((frame) => frame.type === 'invite_status').map((frame) => frame.status);
  expect(told, 'the only word A ever got about the invitation').toEqual(['accepted']);
  expect(a.frames.filter((frame) => frame.type === 'friend')).toEqual([]);
  expect(a.frames.filter((frame) => frame.type === 'hello').flatMap((frame) => frame.friends)).toEqual([]);
  await closeAll(a, b);
});

test('11. B with challenges off: A\'s swords are disabled with the reason, and nothing is sent', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  await setPrivacy(request, b, { allowChallenges: false });
  await openFriends(a);
  const swords = a.page.getByRole('button', { name: `Challenge ${b.nickname}` });
  await expect(swords).toHaveAttribute('aria-disabled', 'true');
  await expect(swords).toHaveAccessibleDescription(`${b.nickname} is not taking challenges`);
  const mark = a.calls.length;
  await swords.click({ force: true }); // the button says it is disabled, and it still answers a tap with the reason
  await expect(a.page.locator('.toast')).toHaveText(`${b.nickname} is not taking challenges`);
  await expect(a.page.getByRole('heading', { name: 'Friends' })).toBeVisible();
  // A's own background progress sync (PUT /progress) may land in this window on a slow machine; it is not a challenge request.
  expect(a.calls.slice(mark).filter((call) => !call.startsWith('PUT /progress')), 'the tap sent nothing').toEqual([]);

  // The server refuses too, for a client that asks anyway.
  const list = (await (await request.get(`${a.base}/api/v1/friends`, { headers: a.auth })).json()) as { friends: { id: string; challengeable: boolean }[] };
  expect(list.friends[0]?.challengeable).toBe(false);
  const forced = await request.post(`${a.base}/api/v1/h2h/challenge`, { headers: a.auth, data: { friendId: list.friends[0]?.id } });
  expect(forced.status()).toBe(403);
  expect(await forced.json()).toEqual({ error: 'challenges_off' });

  // B turns the switch back on in the app; A's swords work again and the challenge arrives.
  await openFriends(b);
  const saved = nextResponse(b.page, 'PUT', /\/device\/privacy$/);
  await b.page.getByRole('switch', { name: 'Let friends challenge me' }).click();
  expect(await (await saved).json()).toEqual({ showOnline: false, allowChallenges: true });
  await openFriends(a);
  await expect(swords).not.toHaveAttribute('aria-disabled', 'true');
  await challenge(a, b);
  await popUp(b.page, a);
  await closeAll(a, b);
});

test('12. visible B connects and disconnects: A\'s open Friends screen changes within 2 s with no list request', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  await setPrivacy(request, b, { showOnline: true });
  await openFriends(a);
  await connected(a);
  const presence = a.page.locator('.friend-row', { hasText: b.nickname }).locator('.presence');
  await expect(presence).toHaveCount(0);
  const mark = a.calls.length;

  await openHome(b);
  await connected(b);
  await expect(presence).toHaveText('Online', { timeout: 2000 });
  await b.page.close(); // the socket closes with the page
  await expect(presence).toHaveCount(0, { timeout: 2000 });

  const since = a.calls.slice(mark);
  expect(since.filter((call) => call.includes('/friends')), 'no list request was sent: the change came over the socket').toEqual([]);
  // A's own background progress sync (PUT /progress) may land in this window on a slow machine; it is not a list request.
  expect(since.filter((call) => !call.startsWith('PUT /progress')), 'A asked the server for nothing else in between').toEqual([]);
  const events = a.frames.filter((frame) => frame.type === 'friend').map((frame) => frame.state);
  expect(events).toEqual(['online', null]);
  await closeAll(a, b);
});

// Not one of the fourteen, added because none of them taps "Not now": the level goes on exactly as it was, a
// visible friend's answer is passed on and a hidden friend's is not, and the challenger can leave and ask again.
for (const visible of [true, false]) {
  test(`extra. B (${visible ? 'visible' : 'hidden'}) taps Not now: the level goes on, and A is told only what B lets friends see`, async ({ browser, request }) => {
    const [a, b] = await friends(browser, request);
    if (visible) await setPrivacy(request, b, { showOnline: true });
    await playALittle(b);
    await connected(b);
    const labels = await cellLabels(b.page);
    await openFriends(a);
    await challenge(a, b);
    const declined = nextResponse(b.page, 'POST', /\/decline$/);
    await (await popUp(b.page, a)).getByRole('button', { name: 'Not now' }).click();
    expect(await (await declined).json()).toEqual({ state: 'declined' });
    await backOnLevel(b.page, labels, 'none');

    await expect(a.page.locator('[data-wait]')).toHaveAttribute('data-wait', visible ? 'declined' : 'sent');
    if (visible) await expect(a.page.getByText(`${b.nickname} said maybe later.`)).toBeVisible();
    const canceled = nextResponse(a.page, 'DELETE', /\/h2h\/challenge\/[A-Z0-9]+$/);
    await a.page.getByRole('button', { name: 'Cancel' }).click();
    const answer = await canceled;
    // A hidden friend's "not now" reads as a cancel that worked; a visible friend's is told as it is.
    expect([answer.status(), await answer.json()]).toEqual(visible ? [409, { error: 'invite_conflict', state: 'declined' }] : [200, { state: 'canceled' }]);
    expect(a.frames.filter((frame) => frame.type === 'invite_status').map((frame) => frame.status)).toEqual(visible ? ['shown', 'declined'] : []);

    // A can ask again at once, and this time B joins.
    await challenge(a, b);
    await (await popUp(b.page, a)).getByRole('button', { name: 'Join' }).click();
    await bothPlaying(a.page, b.page);
    await closeAll(a, b);
  });
}

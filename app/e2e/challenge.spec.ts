import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { bothPlaying, cellLabels, challenge, clockSeconds, clockText, closeAll, connected, COVER, forfeit, friends, marksOf, nextResponse, openFriends, parkedText, playALittle, popUp, savedLevel, type Player } from './challengeKit';
import { holdRequest } from './challengeNet';

// Cases 1 to 3 of the two-client failure suite: the happy
// path with a level under way, both players tapping at the same moment, and both challenging each other at once.
// Cases 4 to 14 are in the other challenge-*.spec.ts files; challengeKit.ts says how the players are made.
interface Snapshot {
  elapsedMs: number;
  paused: boolean;
  hint: unknown;
  play: { marks: number[]; undo: number[][]; redo: number[][]; hintsUsed: number };
}

/** The game that was set aside, as the browser stored it. */
async function snapshot(page: Page): Promise<Snapshot> {
  const text = await parkedText(page);
  expect(text, 'a parked game is in storage during the match').not.toBeNull();
  return JSON.parse(text as string) as Snapshot;
}

/** Behind the cover: the same squares, the clock stopped where it was, and the parked key gone. Then the tap. */
async function tapBack(page: Page, labels: (string | null)[], snap: Snapshot): Promise<void> {
  const cover = page.getByRole('button', { name: COVER });
  await expect(cover).toBeVisible();
  expect(await parkedText(page), 'the parked key is deleted once the restore is verified').toBeNull();
  expect(await cellLabels(page)).toEqual(labels);
  await expect(page.locator('.time')).toHaveText(clockText(snap.elapsedMs));
  await page.waitForTimeout(1500); // a stopped clock shows nothing new: looked at again after more than a second
  await expect(page.locator('.time')).toHaveText(clockText(snap.elapsedMs));
  await cover.click();
  await expect(cover).toHaveCount(0);
}

/** After the tap on a game that was running: undo and redo stacks, hints used, the hint on screen, the clock running. */
async function sameRunningGame(page: Page, labels: (string | null)[], snap: Snapshot): Promise<void> {
  await expect(page.locator('.pause-cover')).toHaveCount(0);
  expect(await cellLabels(page)).toEqual(labels);
  await expect(page.getByRole('button', { name: /^Hint/ }).locator('.badge')).toHaveText(String(3 - snap.play.hintsUsed));
  await expect(page.locator('.hint-panel')).toBeVisible();
  await expect.poll(() => clockSeconds(page), { message: 'the clock runs again' }).toBeGreaterThan(Math.floor(snap.elapsedMs / 1000));
  // The stacks are the real ones: each step back is the board the snapshot recorded, and the redo step is still there.
  await page.getByRole('button', { name: 'Redo' }).click();
  expect(marksOf(await cellLabels(page))).toEqual(snap.play.redo[snap.play.redo.length - 1]);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(marksOf(await cellLabels(page))).toEqual(snap.play.marks);
  for (let step = snap.play.undo.length - 1; step >= 0; step--) {
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(marksOf(await cellLabels(page)), `undo step ${step}`).toEqual(snap.play.undo[step]);
  }
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
}

/** A challenges, B joins from the pop-up, the room starts by itself, A forfeits, B leaves the result. */
async function matchAndBack(a: Player, b: Player): Promise<Snapshot> {
  await openFriends(a);
  await challenge(a, b);
  await expect(a.page.locator('.code-display')).toHaveCount(0); // no room code for a friend challenge
  const sheet = await popUp(b.page, a);
  await sheet.getByRole('button', { name: 'Join' }).click();
  await bothPlaying(a.page, b.page); // no Ready button: the room starts when both are in it
  const snap = await snapshot(b.page);
  await forfeit(a.page);
  await expect(b.page.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await b.page.getByRole('button', { name: 'Leave' }).click();
  return snap;
}

test('1. happy path mid-level: after the match the board, undo, hints, clock and pause state are the same', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  await playALittle(b);
  await connected(b);
  const labels = await cellLabels(b.page);

  const snap = await matchAndBack(a, b);
  expect(snap.play.marks).toEqual(marksOf(labels));
  expect([snap.play.undo.length, snap.play.redo.length, snap.play.hintsUsed, snap.paused]).toEqual([2, 1, 1, false]);
  expect(snap.hint).not.toBeNull();
  const saved = await savedLevel(b.page); // the normal save was flushed when the game was parked

  await tapBack(b.page, labels, snap);
  expect(await savedLevel(b.page), 'the normal save holds the same game').toEqual(saved);
  await sameRunningGame(b.page, labels, snap);

  // A is back where the challenge was sent from.
  await a.page.getByRole('button', { name: 'Leave' }).click();
  await expect(a.page.getByRole('heading', { name: 'Friends' })).toBeVisible();
  await closeAll(a, b);
});

test('1b. happy path with the level paused: it is still paused after the match, with the same clock', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  await playALittle(b);
  await b.page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(b.page.getByRole('button', { name: 'Paused. Tap to resume.' })).toBeVisible();
  await connected(b);
  const labels = await cellLabels(b.page);

  const snap = await matchAndBack(a, b);
  expect(snap.paused).toBe(true);
  await tapBack(b.page, labels, snap);
  await expect(b.page.getByRole('button', { name: 'Paused. Tap to resume.' })).toBeVisible();
  await b.page.waitForTimeout(1200); // still paused: the clock does not move
  await expect(b.page.locator('.time')).toHaveText(clockText(snap.elapsedMs));
  await b.page.getByRole('button', { name: 'Paused. Tap to resume.' }).click();
  await sameRunningGame(b.page, labels, snap);
  await closeAll(a, b);
});

// Run twice: with the cancel let through first and with the accept let through first, a hair apart.
for (const first of ['cancel', 'accept'] as const) raceCase(first);

function raceCase(first: 'cancel' | 'accept'): void {
  test(`2. both tap at once: A cancels as B accepts (${first} first), exactly one wins and neither is stuck`, ({ browser, request }) => bothTap(browser, request, first));
}

async function bothTap(browser: Browser, request: APIRequestContext, first: 'cancel' | 'accept'): Promise<void> {
  const [a, b] = await friends(browser, request);
  await playALittle(b);
  await connected(b);
  const labels = await cellLabels(b.page);
  await openFriends(a);
  await challenge(a, b);
  const sheet = await popUp(b.page, a);

  // Both requests are held at the door and let through together, so the server really gets them at the same moment.
  const cancelPath = /\/h2h\/challenge\/[A-Z0-9]+$/;
  const [heldCancel, heldAccept] = [await holdRequest(a.page, 'DELETE', cancelPath), await holdRequest(b.page, 'POST', /\/accept$/)];
  const canceled = nextResponse(a.page, 'DELETE', cancelPath);
  const accepted = nextResponse(b.page, 'POST', /\/accept$/);
  await a.page.getByRole('button', { name: 'Cancel' }).click();
  await sheet.getByRole('button', { name: 'Join' }).click();
  await Promise.all([heldCancel.seen, heldAccept.seen]);
  for (const held of first === 'cancel' ? [heldCancel, heldAccept] : [heldAccept, heldCancel]) held.release();
  const statuses = [(await canceled).status(), (await accepted).status()];
  test.info().annotations.push({ type: 'winner', description: statuses[0] === 200 ? 'cancel' : 'accept' });
  expect(statuses.sort(), 'one 200 and one 409').toEqual([200, 409]);

  // Neither is stuck. A is back on Friends; B is on the level with the same squares (behind the cover when the
  // accept won and B had already left for the match screens), and nothing is left parked.
  await expect(a.page.getByRole('heading', { name: 'Friends' })).toBeVisible();
  await expect(b.page.getByRole('grid')).toBeVisible({ timeout: 20_000 });
  await expect(b.page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => parkedText(b.page), { timeout: 20_000 }).toBeNull();
  await expect(b.page.locator('[data-cover="quiet"]')).toHaveCount(0);
  const cover = b.page.getByRole('button', { name: COVER });
  if (await cover.isVisible()) await cover.click();
  expect(await cellLabels(b.page)).toEqual(labels);
  await expect(b.page.getByRole('button', { name: 'Undo' })).toBeEnabled();

  // And the two can still race: a new challenge reaches B and starts.
  await challenge(a, b);
  await (await popUp(b.page, a)).getByRole('button', { name: 'Join' }).click();
  await bothPlaying(a.page, b.page);
  await closeAll(a, b);
}

test('3. A and B challenge each other at the same moment: one room, both in it', async ({ browser, request }) => {
  const [a, b] = await friends(browser, request);
  await openFriends(a);
  await openFriends(b);
  await connected(a);
  await connected(b);

  const fromA = nextResponse(a.page, 'POST', /\/h2h\/challenge$/);
  const fromB = nextResponse(b.page, 'POST', /\/h2h\/challenge$/);
  await Promise.all([a.page.getByRole('button', { name: `Challenge ${b.nickname}` }).click(), b.page.getByRole('button', { name: `Challenge ${a.nickname}` }).click()]);
  const [answerA, answerB] = [await fromA, await fromB];
  expect([answerA.status(), answerB.status()]).toEqual([200, 200]);
  const roomA = ((await answerA.json()) as { roomCode: string }).roomCode;
  expect(((await answerB.json()) as { roomCode: string }).roomCode, 'both were given the same room').toBe(roomA);

  await bothPlaying(a.page, b.page);
  await expect(a.page.getByRole('dialog')).toHaveCount(0); // no pop-up for the challenge that was already answered
  await expect(b.page.getByRole('dialog')).toHaveCount(0);
  await forfeit(a.page);
  await expect(b.page.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await expect(a.page.getByText('You lost')).toBeVisible({ timeout: 15_000 });
  for (const page of [a.page, b.page]) {
    await page.getByRole('button', { name: 'Leave' }).click();
    await expect(page.getByRole('heading', { name: 'Friends' })).toBeVisible();
  }
  await closeAll(a, b);
});

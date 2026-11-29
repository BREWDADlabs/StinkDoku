import { existsSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
import { expect, type BrowserContext, type Page } from '@playwright/test';

// The old client (the released v106 game) in a real browser against the current Worker: players who have not updated
// must keep working. The old game's files are not in this repository. A run that has them sets OLD_CLIENT_DIR to the
// folder the old game was served from (the one that holds its index.html); without it the specs that need the old
// game are skipped. The test hands those files to the browser for every address that is not the API. Everything the
// old game sends, every request and both sockets, goes to the suite's own local Worker untouched. Its service worker
// is blocked, so it cannot answer from a cache. What this does not cover: the old game inside the iOS and Android app
// shells.

/** The folder that holds the old game's files, or null when this run has none. */
export function oldClientDir(): string | null {
  const dir = process.env.OLD_CLIENT_DIR;
  return dir ? resolve(dir) : null;
}

/** The folder that holds the old game's files. Throws when OLD_CLIENT_DIR is missing or is not the old game. */
export function oldClientRoot(): string {
  const dir = oldClientDir();
  if (!dir) throw new Error('OLD_CLIENT_DIR is not set: it must name the folder that holds the old game (its index.html)');
  if (!existsSync(join(dir, 'index.html'))) throw new Error(`OLD_CLIENT_DIR (${dir}) has no index.html`);
  return dir;
}

/** Serves the old game's files to this browser; the API and the scene pictures still come from the Worker. */
export async function serveOldClient(context: BrowserContext): Promise<void> {
  const files = oldClientRoot();
  // A page whose document was handed over by the test is treated by Chrome as coming from outside this machine,
  // and is then not allowed to open a socket to 127.0.0.1 without this permission. (A harness matter only.)
  await context.grantPermissions(['local-network-access']);
  await context.route(
    (url) => !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/scenes/'),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      const file = normalize(join(files, path === '/' ? 'index.html' : path));
      if (file.startsWith(files) && existsSync(file) && statSync(file).isFile()) return route.fulfill({ path: file });
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not in the old game' });
    },
  );
}

/** The old game is on screen: its own page, not the current client. */
export async function openOld(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#h2hButton')).toBeVisible();
  await expect(page.locator('.tile').first()).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('main[data-screen]')), 'this is not the current client').toBeNull();
}

const action = (page: Page, name: string): ReturnType<Page['locator']> => page.locator(`[data-action="${name}"]`);

/** Old game: opens "Play a friend" and creates a room. Answers the room code. */
export async function oldCreateRoom(page: Page): Promise<string> {
  await page.locator('#h2hButton').click();
  await action(page, 'h2hCreate').click();
  const code = page.locator('.code-display').first();
  await expect(code).toHaveText(/^[A-Z2-9]{6}$/);
  return ((await code.textContent()) ?? '').trim();
}

export async function oldJoinRoom(page: Page, code: string): Promise<void> {
  await page.locator('#h2hButton').click();
  await page.locator('#h2hCodeInput').fill(code);
  await action(page, 'h2hJoin').click();
}

/** Old game: the lobby is open with its Ready button; taps it. */
export async function oldReady(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  await action(page, 'h2hReady').click();
}

/** Old game: the match board is up (its squares and the opponent bar). The old game makes 6x6 rooms; the current app's challenge is 9x9. */
export async function oldPlaying(page: Page, squares = 36): Promise<void> {
  await expect(page.locator('#h2hBar')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.tile')).toHaveCount(squares, { timeout: 20_000 });
}

export async function oldForfeit(page: Page): Promise<void> {
  await page.locator('#pauseButton').click();
  await action(page, 'h2hForfeitYes').click();
}

/** Old game: Settings, then Friends (which loads the list and the open challenges). */
export async function oldOpenFriends(page: Page): Promise<void> {
  await page.locator('#settingsButton').click();
  await action(page, 'openFriends').click();
  await expect(page.locator('.friend-code')).toBeVisible();
}

export const oldJoinChallenge = (page: Page): Promise<void> => action(page, 'friendsJoinChallenge').first().click();
export const oldChallenge = (page: Page, nickname: string): Promise<void> => page.locator(`[data-action="friendsChallenge"][data-name="${nickname}"]`).click();

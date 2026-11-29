import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page, type Response } from '@playwright/test';

// The two-client failure suite (fourteen numbered cases in the challenge-*.spec.ts files): what every case needs. Two real
// browser contexts play against a local Worker that playwright.config.ts starts for this suite alone (the built app
// and the API on one address). Each case registers its own new players through the API and puts the credential in
// the browser's storage before the app boots, which is how a returning player starts: the live socket opens at boot.
export const SERVER = 'http://127.0.0.1:8793';
/** The same Worker with LIVE_MODE=poll: the live socket is refused and everything goes through fallback polling. */
export const POLL_SERVER = 'http://127.0.0.1:8794';

export const PARKED = 'stinky-dragons-parked-v1';
export const COVER = 'Welcome back, tap to carry on';
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };

export interface Player {
  base: string;
  context: BrowserContext;
  page: Page;
  nickname: string;
  /** The friend code others add this player by. */
  code: string;
  auth: { Authorization: string };
  /** Every request this player's pages made to the API, as "METHOD /path", in order. */
  calls: string[];
  /** Every frame the live socket delivered to this player's pages. */
  frames: { type: string; [key: string]: unknown }[];
  /** Live sockets this player's pages opened. */
  liveSockets: number;
}

/** Records a page's API requests and live socket frames on its player. */
export function watch(player: Player, page: Page): void {
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/v1/')) player.calls.push(`${request.method()} ${url.pathname.replace('/api/v1', '')}`);
  });
  page.on('websocket', (socket) => {
    if (!socket.url().endsWith('/live/ws')) return;
    player.liveSockets += 1;
    socket.on('framereceived', (frame) => {
      try {
        player.frames.push(JSON.parse(String(frame.payload)));
      } catch {
        /* the keep-alive answer is the plain text "pong" */
      }
    });
  });
}

/** A new registered player with a level under way in storage. The page is made but nothing is loaded yet. */
export async function newPlayer(browser: Browser, request: APIRequestContext, base: string = SERVER, prepare?: (context: BrowserContext) => Promise<void>): Promise<Player> {
  const made = await request.post(`${base}/api/v1/device`, { data: { platform: 'web' } });
  expect(made.status(), 'registering a test player').toBe(200);
  const creds = (await made.json()) as { deviceId: string; deviceKey: string; nickname: string };
  const auth = { Authorization: `Device ${creds.deviceId}.${creds.deviceKey}` };
  const list = (await (await request.get(`${base}/api/v1/friends`, { headers: auth })).json()) as { friendCode: string };
  // `prepare` is how the compatibility cases put the old client (v106) in this browser (challengeLegacy.ts).
  const context = await browser.newContext({ baseURL: base, ...(prepare ? { serviceWorkers: 'block' as const } : {}) });
  await prepare?.(context);
  await context.addInitScript(
    ({ save, device }) => {
      if (localStorage.getItem('sd-e2e-seeded')) return; // only once per browser profile: a reload and a second tab find what the app wrote
      localStorage.setItem('sd-e2e-seeded', '1');
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-friends-live', '1'); // Friends Live is a tester-menu switch, off by default
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
      localStorage.setItem('stinky-dragons-device-v1', JSON.stringify(device));
    },
    { save: SAVE, device: creds },
  );
  const player: Player = { base, context, page: await context.newPage(), nickname: creds.nickname, code: list.friendCode, auth, calls: [], frames: [], liveSockets: 0 };
  watch(player, player.page);
  return player;
}

/** `a` adds `b` by code (a friend request) and `b` accepts it. */
export async function befriend(request: APIRequestContext, a: Player, b: Player): Promise<void> {
  const added = await request.post(`${a.base}/api/v1/friends`, { headers: a.auth, data: { code: b.code } });
  expect(added.status(), 'asking the friend').toBe(200);
  const list = (await (await request.get(`${b.base}/api/v1/friends`, { headers: b.auth })).json()) as { requests: { id: string }[] };
  const [asked] = list.requests;
  expect(asked, 'the friend request arrived').toBeTruthy();
  const accepted = await request.post(`${b.base}/api/v1/friends/requests/${asked?.id}/accept`, { headers: b.auth });
  expect(accepted.status(), 'accepting the friend request').toBe(200);
}

/** Two new players who are friends. */
export async function friends(browser: Browser, request: APIRequestContext, base: string = SERVER): Promise<[Player, Player]> {
  const a = await newPlayer(browser, request, base);
  const b = await newPlayer(browser, request, base);
  await befriend(request, a, b);
  return [a, b];
}

export async function setPrivacy(request: APIRequestContext, player: Player, change: { showOnline?: boolean; allowChallenges?: boolean }): Promise<void> {
  const res = await request.put(`${player.base}/api/v1/device/privacy`, { headers: player.auth, data: change });
  expect(res.status(), 'changing the privacy switches').toBe(200);
}

/** Waits until the live socket of this player has delivered its `hello` (the hub knows the player is connected). */
export async function connected(player: Player, sockets = 1): Promise<void> {
  await expect.poll(() => player.frames.filter((f) => f.type === 'hello').length, { message: `${player.nickname} is connected`, timeout: 15_000 }).toBeGreaterThanOrEqual(sockets);
}

/** Opens the app, or opens it again (a full load either way: the app keeps one address for every screen). */
export async function load(page: Page): Promise<void> {
  if (page.url().startsWith('http')) await page.reload();
  else await page.goto('/');
}

/** A fresh load that lands on Home (for a player with no level under way). */
export async function openHome(player: Player, page: Page = player.page): Promise<void> {
  await load(page);
  await expect(page.getByRole('button', { name: /Play a friend/i }).first()).toBeVisible();
}

/** From Home to the Friends screen, with its list loaded. */
export async function openFriends(player: Player, page: Page = player.page): Promise<void> {
  await openHome(player, page);
  await page.getByRole('button', { name: /Play a friend/i }).first().click();
  await page.getByRole('button', { name: 'Friends and challenges' }).click();
  await expect(page.locator('.friend-code')).toBeVisible();
  await page.waitForLoadState('networkidle'); // the screen's own opening requests (the list, the switches) are done
}

/** Opens level 2 and plays a little: three claws, one of them undone, and one hint. */
export async function playALittle(player: Player, page: Page = player.page): Promise<void> {
  await load(page);
  await page.getByRole('button', { name: /Play level 2/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  const cells = page.getByRole('gridcell');
  for (const index of [0, 7, 9]) {
    await cells.nth(index).click();
    await page.waitForTimeout(450); // longer than the double-tap window (400 ms), so each is its own tap
  }
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: /^Hint/ }).click();
  await expect(page.locator('.hint-panel')).toBeVisible();
  await expect.poll(() => clockSeconds(page), { message: 'the solo clock has run' }).toBeGreaterThanOrEqual(1);
}

export const cellLabels = (page: Page): Promise<(string | null)[]> => page.getByRole('gridcell').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('aria-label')?.replace(', hinted square, scratch it out', '').replace(', hinted square', '') ?? null));
export const parkedText = (page: Page): Promise<string | null> => page.evaluate((key) => localStorage.getItem(key), PARKED);
export const clockText = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** The clock above the board, in seconds. */
export async function clockSeconds(page: Page): Promise<number> {
  const [minutes, seconds] = ((await page.locator('.time').textContent()) ?? '0:00').split(':').map(Number);
  return (minutes ?? 0) * 60 + (seconds ?? 0);
}

/** The normal save's entry for level 2 (stored level 12): marks, hints used and the clock. */
export const savedLevel = (page: Page): Promise<unknown> =>
  page.evaluate(() => {
    const save = JSON.parse(localStorage.getItem('stinky-dragons-v2') ?? '{}') as { levels?: Record<string, unknown> };
    return save.levels?.['12'] ?? null;
  });

/** 0 empty, 1 claw, 2 dragon for every square, read from the labels on screen. */
export const marksOf = (labels: (string | null)[]): number[] => labels.map((label) => (label?.includes(', dragon,') ? 2 : label?.includes(', marked,') ? 1 : 0));

/** A's side: challenge that friend from the Friends screen, and wait for the waiting screen. */
export async function challenge(a: Player, friend: Player): Promise<void> {
  await a.page.getByRole('button', { name: `Challenge ${friend.nickname}` }).click();
  await expect(a.page.getByRole('heading', { name: `Waiting for ${friend.nickname}…` })).toBeVisible();
}

/** The pop-up of a challenge from that player. */
export async function popUp(page: Page, from: Player, timeout = 15_000): Promise<ReturnType<Page['getByRole']>> {
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText(`${from.nickname} wants to race you!`, { timeout });
  return sheet;
}

/** Both are on the match board: a friend challenge from the app is 9x9 (81 squares). */
export async function bothPlaying(a: Page, b: Page): Promise<void> {
  await expect(a.getByRole('gridcell')).toHaveCount(81, { timeout: 20_000 });
  await expect(b.getByRole('gridcell')).toHaveCount(81, { timeout: 20_000 });
}

export async function forfeit(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Forfeit' }).first().click();
  await page.getByRole('button', { name: 'Forfeit' }).last().click();
}

/** The response of the next request whose path ends like this. */
export const nextResponse = (page: Page, method: string, pathEnd: RegExp): Promise<Response> =>
  page.waitForResponse((response) => response.request().method() === method && pathEnd.test(new URL(response.url()).pathname));

/**
 * The player is on their level again with the same squares and nothing left parked, and the game goes on. `cover`
 * says how it came back: behind "Welcome back" (it returned from the match screens) or with nothing to tap.
 */
export async function backOnLevel(page: Page, labels: (string | null)[], cover: 'welcome' | 'none'): Promise<void> {
  await expect(page.getByRole('grid')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  if (cover === 'welcome') {
    const button = page.getByRole('button', { name: COVER });
    await expect(button).toBeVisible({ timeout: 20_000 });
    expect(await cellLabels(page)).toEqual(labels);
    await button.click();
  }
  await expect(page.locator('.hold-cover')).toHaveCount(0);
  expect(await cellLabels(page)).toEqual(labels);
  await expect.poll(() => parkedText(page), { message: 'nothing is left parked' }).toBeNull();
  const at = await clockSeconds(page);
  await expect.poll(() => clockSeconds(page), { message: 'the solo clock runs again' }).toBeGreaterThan(at);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
}

/** The squares that hold a dragon, worked out from the colored areas the labels name (one per row, column and area, none touching). */
export function solveBoard(labels: (string | null)[]): number[] {
  const regions = labels.map((label) => Number(/colored area (\d+)/.exec(label ?? '')?.[1] ?? -1));
  const n = Math.round(Math.sqrt(regions.length));
  const cols: number[] = [];
  const place = (row: number): boolean => {
    if (row === n) return true;
    for (let col = 0; col < n; col++) {
      const taken = cols.some((c, r) => c === col || regions[r * n + c] === regions[row * n + col]);
      if (taken || (row > 0 && Math.abs((cols[row - 1] as number) - col) <= 1)) continue;
      cols.push(col);
      if (place(row + 1)) return true;
      cols.pop();
    }
    return false;
  };
  if (!place(0)) throw new Error('the board on screen has no solution');
  return cols.map((col, row) => row * n + col);
}

export async function closeAll(...players: Player[]): Promise<void> {
  for (const player of players) await player.context.close();
}

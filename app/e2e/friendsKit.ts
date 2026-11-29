import { expect, type Page } from '@playwright/test';

// The Friends screen, the invitation sheet and the challenger's waiting screen drawn without a Worker. The
// test plays the server: the device, friends, privacy and challenge routes and the room socket are answered here.
// The ticket route says `poll`, so no live socket is opened and the screens work from what Friends itself loaded.
const ME = '00000000-0000-4000-8000-00000000000a';
const uuid = (n: number): string => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

export const FRIENDS = [
  { id: uuid(1), nickname: 'Zippy Emberpuff 12', streak: 4, bestStreak: 9, playedToday: true, source: 'code', vsMe: { wins: 2, losses: 1 }, state: 'online', challengeable: true },
  { id: uuid(2), nickname: 'Marshmallow Thunderclaw 88', streak: 0, bestStreak: 0, playedToday: false, source: 'code', vsMe: { wins: 0, losses: 0 }, state: 'match', challengeable: true },
  { id: uuid(3), nickname: 'Mossy Gigglescale 31', streak: 1, bestStreak: 3, playedToday: false, source: 'code', vsMe: { wins: 0, losses: 4 }, state: null, challengeable: true },
  { id: uuid(4), nickname: 'Sleepy Zapwing 07', streak: 0, bestStreak: 2, playedToday: false, source: 'code', vsMe: { wins: 1, losses: 1 }, state: null, challengeable: false },
];

/** What the pretend server holds. A test may change it between page loads. */
export interface World {
  /** Open invitations to this player. */
  invites: { roomCode: string; fromNickname: string }[];
  privacy: { showOnline: boolean; allowChallenges: boolean };
  /** Every request the app made, as "METHOD /path". */
  calls: string[];
}

export const newWorld = (): World => ({ invites: [], privacy: { showOnline: false, allowChallenges: true }, calls: [] });

function answer(world: World, method: string, path: string, body: unknown): { status?: number; json: unknown } {
  const now = Date.now();
  if (path === '/device' && method === 'POST') return { json: { deviceId: ME, deviceKey: 'test-key', nickname: 'Sparky Scales 05' } };
  if (path === '/device' && method === 'GET') return { json: { deviceId: ME, nickname: 'Sparky Scales 05', streak: 0, bestStreak: 0, dailyPlayed: 0, h2h: null, ...world.privacy } };
  if (path === '/device/privacy') return { json: Object.assign(world.privacy, body) };
  if (path === '/live/ticket') return { json: { mode: 'poll' } };
  if (path === '/friends' && method === 'GET') return { json: { friendCode: 'ABC234', friends: FRIENDS, pendingChallenges: world.invites.length } };
  if (path === '/friends/challenges') {
    const challenges = world.invites.map((i) => ({ ...i, n: 6, fromId: uuid(1), createdAt: now - 5000, expiresAt: now + 500_000, state: 'pending', shownAt: null }));
    return { json: { challenges, outgoing: [] } };
  }
  const invite = /^\/friends\/challenges\/([A-Z0-9]+)\/(shown|decline|defer)$/.exec(path);
  if (invite) {
    if (invite[2] === 'decline') world.invites = world.invites.filter((i) => i.roomCode !== invite[1]);
    return { json: { state: invite[2] === 'decline' ? 'declined' : 'pending' } };
  }
  if (path === '/h2h/challenge' && method === 'POST') return { json: { roomCode: 'ABC234' } };
  if (path === '/h2h/challenge/ABC234' && method === 'DELETE') return { json: { state: 'canceled' } };
  return { status: 404, json: { error: 'not_found' } };
}

/** Answers the API and the room socket of the one challenge room. Call before the page is opened. */
export async function mockFriends(page: Page, world: World): Promise<void> {
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    world.calls.push(`${request.method()} ${path}`);
    let body: unknown = null;
    try {
      body = request.postDataJSON();
    } catch {
      body = null;
    }
    return route.fulfill(answer(world, request.method(), path, body));
  });
  await page.routeWebSocket(/\/api\/v1\/h2h\/rooms\/ABC234\/ws$/, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string };
      if (message.type !== 'hello') return;
      const players = [{ slot: 'p1', nickname: 'Sparky Scales 05', connected: true, ready: false, auto: true }];
      ws.send(JSON.stringify({ type: 'welcome', roomCode: 'ABC234', you: { slot: 'p1', nickname: 'Sparky Scales 05' }, phase: 'lobby', players, challenge: true }));
      ws.send(JSON.stringify({ type: 'lobby', players }));
    });
  });
}

/** From Home to the Friends screen, with its list loaded. */
export async function openFriends(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Play a friend/i }).first().click();
  await page.getByRole('button', { name: 'Friends and challenges' }).click();
  await expect(page.locator('.friend-code')).toBeVisible();
}

/** Challenges the friend who is not around, and waits for the challenger's waiting screen. */
export async function openWaiting(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Challenge Mossy Gigglescale 31' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for Mossy Gigglescale 31…' })).toBeVisible();
  await expect(page.getByText('Challenge sent to Mossy Gigglescale 31.')).toBeVisible();
}

/** Buttons, links, fields and switches on screen that are smaller than 44 px either way. */
export function smallTargets(page: Page, where: string): Promise<string[]> {
  return page.evaluate((label) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input, [role=switch], [role=radio]')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || el.closest('[inert]')) continue;
      if (r.width < 43.5 || r.height < 43.5) out.push(`${label}: ${el.textContent?.trim().slice(0, 20) || el.getAttribute('aria-label')} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  }, where);
}

/** How far the page and one element reach sideways, against the room they have. */
export function widths(page: Page, selector: string): Promise<{ page: number; viewport: number; scroll: number; client: number; right: number }> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement;
    return { page: document.documentElement.scrollWidth, viewport: window.innerWidth, scroll: el.scrollWidth, client: el.clientWidth, right: Math.round(el.getBoundingClientRect().right * 100) / 100 };
  }, selector);
}

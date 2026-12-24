import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const DEVICE = { deviceId: 'dev-1', deviceKey: 'key-1', nickname: 'Test Dragon 01' };

async function fresh() {
  vi.resetModules();
  const store = new Map<string, string>([['stinky-dragons-device-v1', JSON.stringify(DEVICE)]]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: unknown) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal('location', { origin: 'https://play.stinkdoku.com' });
  const { storage } = await import('./storage');
  await storage.init();
  return import('./apiRoutes');
}

interface Call {
  method: string;
  url: string;
  body: unknown;
  auth: string | undefined;
}

function recordFetch(): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
      calls.push({ method: init.method ?? 'GET', url: url.replace(/^.*\/api\/v1/, ''), body: init.body ? JSON.parse(init.body as string) : undefined, auth: init.headers.Authorization });
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('route functions send the right request', () => {
  const cases: [string, (r: Awaited<ReturnType<typeof fresh>>) => unknown, string, string, unknown][] = [
    ['health', (r) => r.routes.health(), 'GET', '/health', undefined],
    ['nicknameOptions', (r) => r.routes.nicknameOptions(), 'GET', '/nicknames/options', undefined],
    ['randomNickname', (r) => r.routes.randomNickname(), 'GET', '/nicknames/random', undefined],
    ['testerCheck', (r) => r.routes.testerCheck('ember-cloud-claw-47'), 'POST', '/tester/check', { code: 'ember-cloud-claw-47' }],
    ['createDevice', (r) => r.routes.createDevice('Zed', 'ios'), 'POST', '/device', { nickname: 'Zed', platform: 'ios' }],
    ['getDevice', (r) => r.routes.getDevice(), 'GET', '/device', undefined],
    ['deleteDevice', (r) => r.routes.deleteDevice(), 'DELETE', '/device', undefined],
    ['setNickname', (r) => r.routes.setNickname('Zed'), 'PUT', '/device/nickname', { nickname: 'Zed' }],
    ['setPrivacy', (r) => r.routes.setPrivacy({ showOnline: true }), 'PUT', '/device/privacy', { showOnline: true }],
    ['dailyToday', (r) => r.routes.dailyToday(), 'GET', '/daily/today', undefined],
    ['dailyToday (a date)', (r) => r.routes.dailyToday('2026-12-23'), 'GET', '/daily/today?date=2026-12-23', undefined],
    ['dailyStart', (r) => r.routes.dailyStart('2026-11-17'), 'POST', '/daily/start', { date: '2026-11-17' }],
    ['dailyLeaderboard', (r) => r.routes.dailyLeaderboard('2026-11-17'), 'GET', '/daily/leaderboard?date=2026-11-17&limit=50', undefined],
    ['dailyLeaderboard friends', (r) => r.routes.dailyLeaderboard('2026-11-17', { scope: 'friends', limit: 20 }), 'GET', '/daily/leaderboard?date=2026-11-17&scope=friends&limit=20', undefined],
    ['h2hCreateRoom', (r) => r.routes.h2hCreateRoom(6), 'POST', '/h2h/rooms', { n: 6 }],
    ['h2hChallenge', (r) => r.routes.h2hChallenge('f1', 5), 'POST', '/h2h/challenge', { friendId: 'f1', n: 5 }],
    ['addFriend', (r) => r.routes.addFriend('ABC234'), 'POST', '/friends', { code: 'ABC234' }],
    ['removeFriend', (r) => r.routes.removeFriend('f/1'), 'DELETE', '/friends/f%2F1', undefined],
    ['acceptFriendRequest', (r) => r.routes.acceptFriendRequest('p/1'), 'POST', '/friends/requests/p%2F1/accept', undefined],
    ['declineFriendRequest', (r) => r.routes.declineFriendRequest('p/1'), 'POST', '/friends/requests/p%2F1/decline', undefined],
    ['dismissChallenge', (r) => r.routes.dismissChallenge('Ab12'), 'DELETE', '/friends/challenges/Ab12', undefined],
    ['acceptChallenge', (r) => r.routes.acceptChallenge('ABC234'), 'POST', '/friends/challenges/ABC234/accept', undefined],
    ['declineChallenge', (r) => r.routes.declineChallenge('ABC234'), 'POST', '/friends/challenges/ABC234/decline', undefined],
    ['deferChallenge', (r) => r.routes.deferChallenge('ABC234'), 'POST', '/friends/challenges/ABC234/defer', undefined],
    ['challengeShown', (r) => r.routes.challengeShown('ABC234'), 'POST', '/friends/challenges/ABC234/shown', undefined],
    ['cancelChallenge', (r) => r.routes.cancelChallenge('A/1'), 'DELETE', '/h2h/challenge/A%2F1', undefined],
    ['liveTicket', (r) => r.routes.liveTicket(), 'POST', '/live/ticket', undefined],
    ['linkJoin', (r) => r.routes.linkJoin('ABCD2345'), 'POST', '/link/join', { code: 'ABCD2345' }],
    ['unlinkDevice', (r) => r.routes.unlinkDevice('d9'), 'DELETE', '/link/devices/d9', undefined],
    ['putProgress', (r) => r.routes.putProgress({ v: 1 }, 4), 'PUT', '/progress', { progress: { v: 1 }, seq: 4 }],
    ['deleteProgress', (r) => r.routes.deleteProgress(), 'DELETE', '/progress', undefined],
  ];
  for (const [name, call, method, url, body] of cases) {
    it(name, async () => {
      const r = await fresh();
      const calls = recordFetch();
      await call(r);
      expect(calls[0]).toMatchObject({ method, url, body });
    });
  }

  it('createDevice and health do not send the device credential; other calls do', async () => {
    const r = await fresh();
    const calls = recordFetch();
    await r.routes.createDevice();
    await r.routes.health();
    await r.routes.getDevice();
    expect(calls.map((c) => c.auth)).toEqual([undefined, undefined, 'Device dev-1.key-1']);
  });
});

describe('every game route of the Worker has a typed function', () => {
  const index = readFileSync(resolve(process.cwd(), 'src/worker/index.js'), 'utf8');
  const exact = new Set<string>();
  for (const m of index.matchAll(/path === '(\/api\/v1\/[^']+)' && method === '([A-Z]+)'/g)) exact.add(`${m[2]} ${m[1]}`);
  // Socket upgrades are opened by a socket client (platform/h2hClient.ts, platform/liveClient.ts), not by a typed call.
  const IGNORED = [/android-tester/, /\/admin\//, /quickmatch\/ws/, /\/live\/ws$/];

  it('finds the routes in the Worker source', () => {
    expect(exact.size).toBeGreaterThan(25);
  });

  it('ROUTE_COVERAGE lists every route the client may call', async () => {
    const { ROUTE_COVERAGE } = await fresh();
    const covered = new Set(ROUTE_COVERAGE.map((c) => `${c.method} ${c.path}`));
    const missing = [...exact].filter((r) => !IGNORED.some((re) => re.test(r)) && !covered.has(r));
    expect(missing).toEqual([]);
  });

  it('the pattern routes (challenge dismiss, friend remove, device unlink) are covered too', async () => {
    const { ROUTE_COVERAGE } = await fresh();
    expect(index).toContain('challengeMatch && method === \'DELETE\'');
    expect(index).toContain('friendMatch && method === \'DELETE\'');
    expect(index).toContain('deviceMatch && method === \'DELETE\'');
    const covered = ROUTE_COVERAGE.map((c) => `${c.method} ${c.path}`);
    for (const r of ['DELETE /api/v1/friends/challenges/:code', 'DELETE /api/v1/friends/:id', 'DELETE /api/v1/link/devices/:id']) {
      expect(covered).toContain(r);
    }
  });

  it('the invitation routes (accept, decline, defer, shown, cancel) are covered, one function per action', async () => {
    const { ROUTE_COVERAGE } = await fresh();
    expect(index).toContain('inviteMatch && method === \'POST\'');
    expect(index).toContain('cancelMatch && method === \'DELETE\'');
    const actions = /challenges\\\/\(\[A-Za-z0-9\]\+\)\\\/\(([a-z|]+)\)\$/.exec(index);
    expect(actions, 'the action list of the invitation route in src/worker/index.js').not.toBeNull();
    const covered = ROUTE_COVERAGE.map((c) => `${c.method} ${c.path}`);
    for (const action of (actions?.[1] ?? '').split('|')) expect(covered).toContain(`POST /api/v1/friends/challenges/:code/${action}`);
    expect(covered).toContain('DELETE /api/v1/h2h/challenge/:code');
  });

  it('the friend request routes (accept, decline) are covered', async () => {
    const { ROUTE_COVERAGE } = await fresh();
    expect(index).toContain('requestMatch && method === \'POST\'');
    const covered = ROUTE_COVERAGE.map((c) => `${c.method} ${c.path}`);
    for (const action of ['accept', 'decline']) expect(covered).toContain(`POST /api/v1/friends/requests/:id/${action}`);
  });

  it('every listed route names an existing function', async () => {
    const { ROUTE_COVERAGE, routes } = await fresh();
    for (const c of ROUTE_COVERAGE) expect(typeof routes[c.fn], c.fn).toBe('function');
  });
});

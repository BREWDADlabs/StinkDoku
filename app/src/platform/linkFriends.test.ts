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
  return { link: await import('./link'), friends: await import('./friends') };
}

interface Call {
  method: string;
  url: string;
  body: unknown;
}
function recordFetch(): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ method: init.method ?? 'GET', url: url.replace(/^.*\/api\/v1/, ''), body: init.body ? JSON.parse(init.body as string) : undefined });
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('link codes', () => {
  it('normalizes pasted codes: case, dashes, spaces and junk', async () => {
    const { link } = await fresh();
    expect(link.normalizeLinkCode('abcd-efgh')).toBe('ABCDEFGH');
    expect(link.normalizeLinkCode('  a b c d e f g h ')).toBe('ABCDEFGH');
    expect(link.normalizeLinkCode('A0B1C2D3')).toBe('ABC2D3');
    expect(link.normalizeLinkCode(null)).toBe('');
    expect(link.normalizeLinkCode(undefined)).toBe('');
  });
  it('caps at 8 characters, validates and formats', async () => {
    const { link } = await fresh();
    expect(link.normalizeLinkCode('ABCDEFGHJK')).toHaveLength(link.LINK_CODE_LENGTH);
    expect(link.isLinkCode('ABCDEFGH')).toBe(true);
    expect(link.isLinkCode('abcdefgh')).toBe(false);
    expect(link.isLinkCode('ABCDEFG0')).toBe(false);
    expect(link.isLinkCode('')).toBe(false);
    expect(link.formatLinkCode('abcdefgh')).toBe('ABCD EFGH');
    expect(link.formatLinkCode('abc')).toBe('ABC');
  });
  it('labels devices', async () => {
    const { link } = await fresh();
    expect(['ios', 'android', 'web', null].map(link.deviceLabel)).toEqual(['iPhone', 'Android', 'Web browser', 'Device']);
  });
});

describe('link API and Game Center', () => {
  it('uses the documented paths and methods', async () => {
    const { link } = await fresh();
    const calls = recordFetch();
    await link.linkApi.createCode();
    await link.linkApi.join('abcd-efgh');
    await link.linkApi.devices();
    await link.linkApi.unlink('dev-1');
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/link/code'], ['POST', '/link/join'], ['GET', '/link/devices'], ['DELETE', '/link/devices/dev-1']]);
    expect(calls[1]?.body).toEqual({ code: 'ABCDEFGH' });
  });
  it('maps every error code the link endpoints return', async () => {
    const { link } = await fresh();
    const m = link.linkErrorMessage;
    expect(m({ code: 'bad_code' })).toMatch(/8 letters/);
    expect(m({ code: 'no_code' })).toMatch(/not found/);
    expect(m({ code: 'expired' })).toMatch(/expired/);
    expect(m({ code: 'used' })).toMatch(/already used/);
    expect(m({ code: 'self_code' })).toMatch(/your own code/);
    expect(m({ code: 'last_device' })).toMatch(/only linked device/);
    expect(m({ code: 'no_device' })).toMatch(/not linked/);
    expect(m({ code: 'rate_limited' })).toMatch(/Slow down/);
    expect(m({ code: 'network', message: 'offline' })).toBe('offline');
    expect(m({ code: 'platform_mismatch' })).toMatch(/different Game Center/);
    expect(m({ code: 'bad_signature' })).toMatch(/could not confirm/);
    expect(m({ code: 'verify_unavailable' })).toMatch(/Try again later/);
    expect(m({ code: 'whatever' })).toMatch(/could not link/);
    expect(m(null)).toMatch(/could not link/);
  });
  it('Game Center: posts only the signed identity, and says progress follows the player', async () => {
    const { link } = await fresh();
    const calls = recordFetch();
    await link.linkApi.platform({ playerId: 'T:1', publicKeyUrl: 'https://static.gc.apple.com/k.cer', signature: 'c2ln', salt: 'c2FsdA==', timestamp: 1, extra: 'leak' });
    expect(calls[0]?.url).toBe('/link/platform');
    expect(Object.keys(calls[0]?.body as object).sort()).toEqual(['platform', 'playerId', 'publicKeyUrl', 'salt', 'signature', 'timestamp']);
    expect(link.gameCenterConfirmation({ merged: false }).text).toMatch(/across your Apple devices/);
    const merged = link.gameCenterConfirmation({ merged: true, nickname: 'Puffy Snortwing 42' });
    expect(merged.title).toBe('Welcome back, Puffy Snortwing 42!');
    expect(merged.text).toMatch(/nothing was lost/i);
  });
  it('suggests a second device about every 10 wins, and never once synced', async () => {
    const { link } = await fresh();
    expect([0, 1, 9, 11, 19].some((n) => link.syncNudgeDue(n, false))).toBe(false);
    expect(link.syncNudgeDue(10, false)).toBe(true);
    expect(link.syncNudgeDue(20, false)).toBe(true);
    expect(link.syncNudgeDue(10, true)).toBe(false);
    expect(link.syncNudgeDue(undefined, false)).toBe(false);
  });
});

describe('friend codes and platform hashing', () => {
  it('normalizes, validates and formats', async () => {
    const { friends: f } = await fresh();
    expect(f.normalizeFriendCode('abc-def')).toBe('ABCDEF');
    expect(f.normalizeFriendCode('A0B1C2')).toBe('ABC2');
    expect(f.normalizeFriendCode(null)).toBe('');
    expect(f.normalizeFriendCode('ABCDEFGH')).toHaveLength(f.FRIEND_CODE_LENGTH);
    expect(f.isFriendCode('ABC234')).toBe(true);
    expect(f.isFriendCode('abc234')).toBe(false);
    expect(f.isFriendCode('ABC12O')).toBe(false);
    expect(f.formatFriendCode('abc234')).toBe('ABC 234');
    expect(f.formatFriendCode('abc')).toBe('ABC');
    expect(['ios', 'android', 'windows'].map(f.platformLabel)).toEqual(['Game Center', 'Play Games', 'your platform account']);
  });
  it('hashes "<platform>:<id>" as lowercase sha256 hex with the exact scheme the server expects', async () => {
    const { friends: f } = await fresh();
    const hash = await f.platformHash('ios', 'player-1');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe('af259889466e29a531f227d638bb0bb4341722c4705686fd0c9e2f26421b4f67');
    expect(await f.platformHash('android', 'player-1')).not.toBe(hash);
    expect(await f.platformHash('ios', null)).toBeNull();
    expect(await f.platformHash('ios', '')).toBeNull();
    vi.stubGlobal('crypto', {});
    expect(await f.platformHash('ios', 'player-1')).toBeNull();
    expect(await f.buildPlatformSync('ios', 'me', ['a'])).toBeNull();
  });
  it('builds a sync payload without ever including a raw id', async () => {
    const { friends: f } = await fresh();
    const payload = await f.buildPlatformSync('ios', 'me-123', ['a-1', 'b-2']);
    expect(payload?.friendHashes).toHaveLength(2);
    expect(JSON.stringify(payload)).not.toContain('me-123');
    expect(JSON.stringify(payload)).not.toContain('a-1');
  });
});

describe('friends API', () => {
  it('uses the documented paths and methods', async () => {
    const { friends: f } = await fresh();
    const calls = recordFetch();
    await f.friendsApi.list();
    await f.friendsApi.add('abc-def');
    await f.friendsApi.remove('dev-1');
    await f.friendsApi.rotateCode();
    await f.friendsApi.challenges();
    await f.friendsApi.dismissChallenge('ABC234');
    await f.friendsApi.challenge('friend-1', 7);
    await f.friendsApi.syncPlatform({ platform: 'ios', selfHash: 'a'.repeat(64), friendHashes: [] });
    await f.friendsApi.friendsLeaderboard('2026-11-02');
    await f.friendsApi.randomNickname();
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['GET', '/friends'],
      ['POST', '/friends'],
      ['DELETE', '/friends/dev-1'],
      ['POST', '/friends/code/rotate'],
      ['GET', '/friends/challenges'],
      ['DELETE', '/friends/challenges/ABC234'],
      ['POST', '/h2h/challenge'],
      ['POST', '/friends/platform'],
      ['GET', '/daily/leaderboard?date=2026-11-02&scope=friends&limit=50'],
      ['GET', '/nicknames/random'],
    ]);
    expect(calls[1]?.body).toEqual({ code: 'ABCDEF' });
    expect(calls[6]?.body).toEqual({ friendId: 'friend-1', n: 7 });
  });
  it('maps every error code the friends endpoints return', async () => {
    const { friends: f } = await fresh();
    const m = f.friendErrorMessage;
    expect(m({ code: 'bad_code' })).toMatch(/6 letters/);
    expect(m({ code: 'no_code' })).toMatch(/No dragon found/);
    expect(m({ code: 'already_friends' })).toMatch(/already friends/);
    expect(m({ code: 'self_code' })).toMatch(/your own code/);
    expect(m({ code: 'too_many_friends' })).toMatch(/full/);
    expect(m({ code: 'friend_list_full' })).toMatch(/full/);
    expect(m({ code: 'rate_limited' })).toMatch(/Slow down/);
    expect(m({ code: 'not_friends' })).toMatch(/challenge a friend/);
    expect(m({ code: 'network', message: 'offline' })).toBe('offline');
    expect(m({ code: 'whatever' })).toMatch(/could not/);
    expect(m(null)).toMatch(/could not/);
  });
});

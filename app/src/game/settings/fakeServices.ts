// Test helper: account services with no network and no platform (the web case).
import { vi } from 'vitest';
import type { AccountServices } from '../accountServices';

export function fakeServices(over: Partial<AccountServices> = {}): AccountServices {
  const sync = { request: vi.fn(), now: vi.fn(async () => true), idle: vi.fn(async () => undefined), cancel: vi.fn(), waiting: false, running: false, identityReset: vi.fn(), adoptReset: vi.fn() };
  let creds: { deviceId: string; deviceKey: string; nickname: string } | null = { deviceId: 'd1', deviceKey: 'k1', nickname: 'Test Dragon 01' };
  const identity = {
    ensureDevice: vi.fn(async (n?: string | null) => (creds = { deviceId: 'd2', deviceKey: 'k2', nickname: n || 'New Dragon' })),
    loadCreds: () => creds,
    saveCreds: vi.fn((c: typeof creds) => void (creds = c)),
    recoverIdentity: vi.fn(async () => undefined),
    routes: {
      setNickname: vi.fn(async (nickname: string) => ({ nickname })),
      randomNickname: vi.fn(async () => ({ nickname: 'Puffy Snortwing 42' })),
      nicknameOptions: vi.fn(async () => ({ options: ['Sleepy Zapwing 07', 'Zippy Emberpuff 12', 'Mossy Gigglescale 31'], customAllowed: true })),
      deleteDevice: vi.fn(async () => ({ deleted: true as const })),
      deleteProgress: vi.fn(async () => ({ reset: true as const, updatedAt: 1, r: 5 })),
    },
    link: {
      createCode: vi.fn(async () => ({ code: 'ABCDEFGH', expiresAt: 1 })),
      join: vi.fn(async () => ({ linked: true as const, nickname: 'Joined Dragon', deviceCount: 2 })),
      platform: vi.fn(),
      devices: vi.fn(async () => ({ devices: [{ id: 'd1', platform: 'web', thisDevice: true }, { id: 'd9', platform: 'ios' }], count: 2 })),
      unlink: vi.fn(async () => ({ unlinked: true as const, self: false })),
    },
    cancelReminder: vi.fn(async () => undefined),
    clearStorage: vi.fn(),
    clearScenes: vi.fn(async () => undefined),
    setSynced: vi.fn(),
    sync,
    restart: vi.fn(),
  };
  const platform = {
    services: { isAvailable: vi.fn(async () => ({ available: false, platform: 'web', reason: 'web' })), signIn: vi.fn(), signOut: vi.fn(), getIdentity: vi.fn(), getFriends: vi.fn(async () => ({ friends: [] })) },
    ensureDevice: identity.ensureDevice as never,
    loadCreds: identity.loadCreds,
    saveCreds: identity.saveCreds as never,
    claim: vi.fn(),
    syncFriends: vi.fn(),
    setNickname: vi.fn(async (name: string) => ({ nickname: name })),
    setSynced: vi.fn(),
    sync,
  };
  return { sync, identity: identity as never, platform: platform as never, friends: fakeFriends() as never, privacy: fakePrivacy(), race: fakeRace() as never, h2h: fakeH2h() as never, ...over };
}

function fakeFriends() {
  const friends = {
    ensureIdentity: vi.fn(async () => null),
    api: {
      list: vi.fn(async () => ({ friendCode: 'ABC234', pendingChallenges: 1, friends: [{ id: 'f1', nickname: 'Zippy Emberpuff 12', streak: 4, playedToday: true, vsMe: { wins: 2, losses: 1 } }, { id: 'f2', nickname: 'Mossy Gigglescale 31', streak: 0, playedToday: false, vsMe: { wins: 0, losses: 0 } }] })),
      challenges: vi.fn(async () => ({ challenges: [{ roomCode: 'ROOM42', fromNickname: 'Sleepy Zapwing 07' }] })),
      add: vi.fn(async () => ({ added: true as const, friend: { id: 'f3', nickname: 'New Friend' } })),
      remove: vi.fn(async () => ({ removed: true as const })),
      acceptRequest: vi.fn(async (id: string) => ({ added: true as const, friend: { id, nickname: id } })),
      declineRequest: vi.fn(async () => ({ declined: true as const })),
      rotateCode: vi.fn(async () => ({ friendCode: 'XYZ789' })),
      dismissChallenge: vi.fn(async () => ({})),
      challenge: vi.fn(async () => ({ roomCode: 'NEWROOM' })),
    },
  };
  return friends;
}

/** A pretend server for the two privacy switches: it stores what it is sent and answers what it has. */
function fakePrivacy(): AccountServices['privacy'] {
  const stored = { showOnline: false, allowChallenges: true };
  return {
    hasCreds: () => true,
    ensureIdentity: vi.fn(async () => null),
    get: vi.fn(async () => ({ ...stored })),
    set: vi.fn(async (change: Partial<typeof stored>) => ({ ...Object.assign(stored, change) })),
  };
}

function fakeRace() {
  const race = {
    today: vi.fn(),
    start: vi.fn(),
    submit: vi.fn(),
    ensureIdentity: vi.fn(async () => null),
    leaderboard: vi.fn(async (date: string, scope: string) => ({ date, scope, total: 2, me: { rank: 2, elapsedMs: 70000, penaltyMs: 0, adjustedMs: 70000 }, entries: [{ rank: 1, nickname: 'Zippy Emberpuff 12', elapsedMs: 50000, penaltyMs: 5000, adjustedMs: 55000, hints: 0, mistakes: 1 }, { rank: 2, nickname: 'Me Dragon', elapsedMs: 70000, penaltyMs: 0, adjustedMs: 70000, hints: 0, mistakes: 0 }] })),
    now: () => Date.now(),
  };
  return race;
}

function fakeH2h() {
  return { create: vi.fn(async () => undefined), join: vi.fn(async () => undefined), quick: vi.fn(async () => undefined), challenge: vi.fn(async () => true), ready: vi.fn(), forfeit: vi.fn(), rematch: vi.fn(), leave: vi.fn(), dispose: vi.fn() };
}

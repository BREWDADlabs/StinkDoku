import { describe, expect, it, vi } from 'vitest';
import { platformSignIn, type PlatformDeps } from './platformLink';

const CREDS = { deviceId: 'd1', deviceKey: 'k1', nickname: 'Me' };
function deps(platform: string, claimResult: 'ok' | 'fail', calls: string[]): PlatformDeps {
  return {
    services: { isAvailable: async () => ({ available: true, platform }), signIn: async () => ({ signedIn: true, playerId: 'P1' }), getIdentity: async () => ({ ok: true, playerId: 'P1', publicKeyUrl: 'u', signature: 's', salt: 't', timestamp: 1 }), getFriends: async () => ({ friends: [{ playerId: 'F1', teamPlayerId: 'T1' }] }) },
    ensureDevice: async () => CREDS, loadCreds: () => CREDS, saveCreds: vi.fn(),
    claim: vi.fn(async () => { calls.push('claim'); if (claimResult === 'fail') throw { code: 'network' }; return { merged: false }; }),
    syncFriends: vi.fn(async () => { calls.push('syncFriends'); return {}; }), setSynced: vi.fn(),
    sync: { now: vi.fn(async () => true), request: vi.fn(), idle: vi.fn(), cancel: vi.fn(), waiting: false, running: false, identityReset: vi.fn(), adoptReset: vi.fn() },
    onSignedIn: () => calls.push('onSignedIn'),
  } as unknown as PlatformDeps;
}

describe('Game Center sign-in order', () => {
  it('signed-in first, then the claim, then the friends', async () => {
    const calls: string[] = [];
    await platformSignIn(deps('ios', 'ok', calls));
    expect(calls).toEqual(['onSignedIn', 'claim', 'syncFriends']);
  });
  it('a failed claim still reports signed-in and still shares the friends, and says it failed', async () => {
    const calls: string[] = [];
    const res = await platformSignIn(deps('ios', 'fail', calls));
    expect(calls).toEqual(['onSignedIn', 'claim', 'syncFriends']);
    expect(res.kind).toBe('failed');
  });
  it('Play Games has no claim: only the friends are shared', async () => {
    const calls: string[] = [];
    expect((await platformSignIn(deps('android', 'ok', calls))).kind).toBe('signedIn');
    expect(calls).toEqual(['syncFriends']);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { platformSignIn, platformStatus, type PlatformDeps } from './platformLink';

const CREDS = { deviceId: 'd1', deviceKey: 'k1', nickname: 'My Dragon' };

function setup(platform = 'ios', signIn: Record<string, unknown> = { signedIn: true, playerId: 'P1', displayName: 'GC Name' }, over: Partial<PlatformDeps> = {}) {
  let creds: typeof CREDS | null = CREDS;
  const deps: PlatformDeps = {
    services: {
      isAvailable: vi.fn(async () => ({ available: true, platform })),
      signIn: vi.fn(async () => signIn),
      signOut: vi.fn(),
      getIdentity: vi.fn(async () => ({ ok: true, playerId: 'P1', publicKeyUrl: 'u', signature: 's', salt: 't', timestamp: 1 })),
      getFriends: vi.fn(async () => ({ friends: [{ playerId: 'F1', displayName: 'Friend' }] })),
    } as unknown as PlatformDeps['services'],
    ensureDevice: vi.fn(async () => (creds = CREDS)),
    loadCreds: () => creds,
    saveCreds: vi.fn((c) => void (creds = c as typeof CREDS)),
    claim: vi.fn(async () => ({ merged: false, nickname: 'My Dragon' })),
    syncFriends: vi.fn(async () => ({})),
    setSynced: vi.fn(),
    sync: { request: vi.fn(), now: vi.fn(async () => true), idle: vi.fn(async () => undefined), cancel: vi.fn(), waiting: false, running: false, identityReset: vi.fn(), adoptReset: vi.fn() },
    ...over,
  };
  return deps;
}

describe('platform sign-in', () => {
  it('is hidden when the platform offers nothing (web)', async () => {
    const deps = setup();
    (deps.services.isAvailable as ReturnType<typeof vi.fn>).mockResolvedValue({ available: false, platform: 'web', reason: 'web' });
    expect(await platformStatus(deps)).toBeNull();
    expect((await platformSignIn(deps)).kind).toBe('unavailable');
  });
  it('Game Center: signs in, shares only hashes, claims by Apple identity and marks synced', async () => {
    const deps = setup();
    const res = await platformSignIn(deps);
    expect(res).toMatchObject({ kind: 'connected', merged: false, title: 'Game Center is connected' });
    const sent = JSON.stringify((deps.syncFriends as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(sent).not.toContain('P1');
    expect(sent).not.toContain('F1');
    expect(deps.setSynced).toHaveBeenCalledWith(true);
    expect(deps.sync.now).toHaveBeenCalledTimes(1); // only the sync before the claim: nothing was merged
    expect(deps.sync.adoptReset).not.toHaveBeenCalled();
  });
  it('a merged dragon keeps its name, and the merged progress is synced', async () => {
    const deps = setup('ios', undefined, { claim: vi.fn(async () => ({ merged: true, nickname: 'Old Dragon' })) });
    const res = await platformSignIn(deps);
    expect(res).toMatchObject({ kind: 'connected', merged: true, title: 'Welcome back, Old Dragon!' });
    expect(deps.sync.now).toHaveBeenCalledTimes(2);
  });
});

describe('platform sign-in order', () => {
  it('syncs first, claims, then adopts the merged reset mark before the sync that brings the merge', async () => {
    const order: string[] = [];
    const deps = setup('ios', undefined, { claim: vi.fn(async () => (order.push('claim'), { merged: true, nickname: 'Old Dragon' })) });
    deps.sync.now = vi.fn(async () => (order.push('sync'), true));
    deps.sync.adoptReset = vi.fn(() => void order.push('adopt'));
    await platformSignIn(deps);
    expect(order).toEqual(['sync', 'claim', 'adopt', 'sync']);
  });
  it('a sync that fails does not stop the sign-in', async () => {
    const deps = setup('ios', undefined, { claim: vi.fn(async () => ({ merged: true, nickname: 'Old Dragon' })) });
    deps.sync.now = vi.fn(async () => Promise.reject(new Error('offline')));
    expect(await platformSignIn(deps)).toMatchObject({ kind: 'connected', merged: true });
  });
  it('explains each way a sign-in can fail, and never throws', async () => {
    expect(await platformSignIn(setup('ios', { signedIn: false, reason: 'not_signed_in' }))).toEqual({ kind: 'failed', message: 'Sign in to Game Center on this device first.' });
    expect(((await platformSignIn(setup('ios', { signedIn: false, reason: 'timeout' }))) as { message: string }).message).toMatch(/did not respond/);
    expect(((await platformSignIn(setup('ios', { signedIn: false }))) as { message: string }).message).toMatch(/Could not sign in/);
    const noId = setup();
    (noId.services.getIdentity as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false });
    expect(await platformSignIn(noId)).toMatchObject({ kind: 'failed', message: expect.stringMatching(/could not confirm/) });
    const bad = setup('ios', undefined, { claim: vi.fn(async () => Promise.reject({ code: 'platform_mismatch' })) });
    expect(await platformSignIn(bad)).toMatchObject({ kind: 'failed', message: expect.stringMatching(/different Game Center/) });
  });
  it('Play Games signs in and shares friends, with no Apple claim and no name offer', async () => {
    const deps = setup('android');
    expect(await platformSignIn(deps)).toEqual({ kind: 'signedIn' });
    expect(deps.claim).not.toHaveBeenCalled();
    expect(deps.services.getIdentity).not.toHaveBeenCalled();
  });
  it('a Game Center link keeps the assigned name: the Game Center display name is never offered or sent', async () => {
    const deps = setup('ios', { signedIn: true, playerId: 'P1', displayName: 'GC Name' });
    const res = await platformSignIn(deps);
    expect(res).not.toHaveProperty('offerName');
    expect(JSON.stringify(res)).not.toContain('GC Name');
    expect(deps.loadCreds()?.nickname).toBe('My Dragon');
    expect(deps.saveCreds).not.toHaveBeenCalledWith(expect.objectContaining({ nickname: 'GC Name' }));
  });
});

describe('Game Center friend hashes', () => {
  it('are made from the team player id, the id the server verifies', async () => {
    const deps = setup('ios', undefined, {
      services: {
        ...setup().services,
        getFriends: vi.fn(async () => ({ friends: [{ playerId: 'F1', teamPlayerId: 'F1T' }, { playerId: 'F2' }] })),
      } as unknown as PlatformDeps['services'],
    });
    await platformSignIn(deps);
    const body = (deps.syncFriends as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { friendHashes: string[] };
    // sha256('gc-team:F1T'), the same as gcIdentityHash('F1T') on the server (test/worker/friend-request-abuse.test.js).
    // A friend without a team player id (an older native shell) is left out.
    expect(body.friendHashes).toEqual(['c55b57e62155ab5456b085153400ff5cf229388281dee191bc9ceec31a152876']);
  });
});

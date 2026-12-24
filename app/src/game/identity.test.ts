import { describe, expect, it, vi } from 'vitest';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../platform/saveTypes';
import { chooseNickname, deleteMyData, joinLinkCode, listDevices, nicknameOptions, randomNickname, resetProgress, showLinkCode, unlinkDevice, type IdentityDeps } from './identity';
import { createGameStore } from './store/store';

const CREDS = { deviceId: 'd1', deviceKey: 'k1', nickname: 'Old Name' };

function setup(save: SaveV2 = defaultSave(), over: Partial<IdentityDeps> = {}, creds: typeof CREDS | null = CREDS) {
  const extras = { ...defaultExtras(), lessons: ['single'], badges: { 'first-level': '2026-11-01' }, prefs: { ...defaultExtras().prefs, textSize: 'large' as const } };
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: () => ({ ...defaultSettings(), sound: false }), writeSettings: () => true, loadExtras: () => extras, writeExtras: () => true },
  });
  let current = creds;
  const deps: IdentityDeps = {
    ensureDevice: vi.fn(async (n) => (current = { deviceId: 'new', deviceKey: 'nk', nickname: n || 'Random Dragon' })),
    loadCreds: () => current,
    saveCreds: vi.fn((c) => void (current = c as typeof CREDS)),
    recoverIdentity: vi.fn(async () => undefined),
    routes: {
      setNickname: vi.fn(async (nickname: string) => ({ nickname })),
      randomNickname: vi.fn(async () => ({ nickname: 'Puffy Snortwing 42' })),
      nicknameOptions: vi.fn(async () => ({ options: ['A', 'B', 'C'], customAllowed: true })),
      deleteDevice: vi.fn(async () => ({ deleted: true as const })),
      deleteProgress: vi.fn(async () => ({ reset: true as const, updatedAt: 1, r: 12 })),
    },
    link: {
      createCode: vi.fn(async () => ({ code: 'ABCDEFGH', expiresAt: 1 })),
      join: vi.fn(async () => ({ linked: true as const, nickname: 'Joined Dragon', deviceCount: 2 })),
      platform: vi.fn(),
      devices: vi.fn(async () => ({ devices: [{ id: 'd1' }], count: 1 })),
      unlink: vi.fn(async () => ({ unlinked: true as const, self: false })),
    },
    cancelReminder: vi.fn(async () => undefined),
    clearStorage: vi.fn(),
    clearScenes: vi.fn(async () => undefined),
    setSynced: vi.fn(),
    sync: { request: vi.fn(), now: vi.fn(async () => true), idle: vi.fn(async () => undefined), cancel: vi.fn(), waiting: false, running: false, identityReset: vi.fn(), adoptReset: vi.fn() },
    restart: vi.fn(),
    ...over,
  };
  return { store, deps };
}

describe('nickname', () => {
  it('changes it on the server and keeps it with the device credential', async () => {
    const { deps } = setup();
    const out = await chooseNickname(deps, 'New Name');
    expect(out.ok).toBe(true);
    expect(deps.routes.setNickname).toHaveBeenCalledWith('New Name');
    expect(deps.saveCreds).toHaveBeenCalledWith({ ...CREDS, nickname: 'New Name' });
  });
  it('registers the device when it has none yet', async () => {
    const { deps } = setup(defaultSave(), {}, null);
    await chooseNickname(deps, 'Fresh Name');
    expect(deps.ensureDevice).toHaveBeenCalledWith('Fresh Name');
    expect(deps.routes.setNickname).not.toHaveBeenCalled();
  });
  it('a device that had no identity asks for a sync once it has one, so earlier play reaches the server', async () => {
    const { deps } = setup(defaultSave(), {}, null);
    await chooseNickname(deps, 'Fresh Name');
    expect(deps.sync.request).toHaveBeenCalledTimes(1);
  });
  it('says so when the filter refuses a name', async () => {
    const { deps } = setup(defaultSave(), { routes: { ...setup().deps.routes, setNickname: vi.fn(async () => Promise.reject({ code: 'bad_nickname' })) } });
    expect(await chooseNickname(deps, 'nope')).toEqual({ ok: false, message: 'That name is not allowed. Try another.' });
  });
  it('rolls a random name from the server, and lists the options', async () => {
    const { deps } = setup();
    expect((await randomNickname(deps)).ok).toBe(true);
    expect(deps.routes.setNickname).toHaveBeenCalledWith('Puffy Snortwing 42');
    expect(await nicknameOptions(deps)).toEqual({ options: ['A', 'B', 'C'], customAllowed: true });
  });
});

describe('joining a link', () => {
  it('joining asks the sync to adopt the merged reset mark before the joined sync, so the merge cannot wipe this device', async () => {
    const order: string[] = [];
    const { deps } = setup();
    deps.sync.adoptReset = vi.fn(() => void order.push('adopt'));
    deps.sync.now = vi.fn(async () => (order.push('sync'), true));
    await joinLinkCode(deps, 'ABCDEFGH');
    expect(order.slice(-2)).toEqual(['adopt', 'sync']);
  });
});

describe('linking', () => {
  it('shows a code, and joining normalizes it, keeps the new name, marks the device synced and syncs', async () => {
    const { deps } = setup();
    expect(await showLinkCode(deps)).toEqual({ code: 'ABCDEFGH', expiresAt: 1 });
    const out = await joinLinkCode(deps, 'abcd-efgh');
    expect(out).toMatchObject({ ok: true, nickname: 'Joined Dragon', message: 'Linked! You are now Joined Dragon.' });
    expect(deps.link.join).toHaveBeenCalledWith('ABCDEFGH');
    expect(deps.setSynced).toHaveBeenCalledWith(true);
    expect(deps.sync.now).toHaveBeenCalled();
  });
  it('showing a code syncs first, so progress made before now is on the server when the code is used', async () => {
    const order: string[] = [];
    const { deps } = setup();
    deps.sync.now = vi.fn(async () => (order.push('sync'), true));
    deps.link.createCode = vi.fn(async () => (order.push('code'), { code: 'ABCDEFGH', expiresAt: 1 }));
    expect(await showLinkCode(deps)).toEqual({ code: 'ABCDEFGH', expiresAt: 1 });
    expect(order).toEqual(['sync', 'code']);
  });
  it('a device with no identity registers, then syncs, then makes the code', async () => {
    const order: string[] = [];
    const { deps } = setup(defaultSave(), {}, null);
    const ensure = deps.ensureDevice;
    deps.ensureDevice = vi.fn(async (n) => (order.push('register'), ensure(n)));
    deps.sync.now = vi.fn(async () => (order.push('sync'), true));
    deps.link.createCode = vi.fn(async () => (order.push('code'), { code: 'ABCDEFGH', expiresAt: 1 }));
    await showLinkCode(deps);
    expect(order).toEqual(['register', 'sync', 'code']);
  });
  it('a sync that cannot run (offline) or fails does not stop the code', async () => {
    for (const now of [vi.fn(async () => false), vi.fn(async () => Promise.reject(new Error('down')))]) {
      const { deps } = setup();
      deps.sync.now = now;
      expect(await showLinkCode(deps)).toEqual({ code: 'ABCDEFGH', expiresAt: 1 });
    }
  });
  it('refuses a malformed code without calling the server, and explains server errors', async () => {
    const { deps } = setup();
    expect((await joinLinkCode(deps, 'abc')).message).toBe('Link codes are 8 letters and numbers.');
    expect(deps.link.join).not.toHaveBeenCalled();
    const bad = setup(defaultSave(), { link: { ...setup().deps.link, join: vi.fn(async () => Promise.reject({ code: 'expired' })) } });
    expect((await joinLinkCode(bad.deps, 'ABCDEFGH')).message).toMatch(/expired/);
    expect(bad.deps.setSynced).not.toHaveBeenCalled();
  });
  it('lists devices, and unlinking this device gives it a fresh identity but keeps progress', async () => {
    const { deps } = setup();
    expect(await listDevices(deps)).toEqual({ devices: [{ id: 'd1' }], count: 1 });
    await unlinkDevice(deps, 'other');
    expect(deps.recoverIdentity).not.toHaveBeenCalled();
    const self = setup(defaultSave(), { link: { ...setup().deps.link, unlink: vi.fn(async () => ({ unlinked: true as const, self: true })) } });
    expect((await unlinkDevice(self.deps, 'd1')).ok).toBe(true);
    expect(self.deps.recoverIdentity).toHaveBeenCalledOnce();
  });
});

describe('joining a link code', () => {
  it('joining syncs this device first, so a long history reaches the server before it is merged into the other dragon', async () => {
    const order: string[] = [];
    const { deps } = setup();
    deps.sync.now = vi.fn(async () => (order.push('sync'), true));
    deps.link.join = vi.fn(async () => (order.push('join'), { linked: true as const, nickname: 'Joined Dragon', deviceCount: 2 }));
    await joinLinkCode(deps, 'ABCDEFGH');
    expect(order).toEqual(['sync', 'join', 'sync']);
  });
  it('a sync that cannot run (offline) does not stop the join', async () => {
    const { deps } = setup();
    deps.sync.now = vi.fn(async () => Promise.reject(new Error('offline')));
    expect((await joinLinkCode(deps, 'ABCDEFGH')).ok).toBe(true);
  });
});

describe('Reset progress', () => {
  it('clears progress and extras but keeps settings and preferences, then tells the server', async () => {
    const save = defaultSave();
    save.unlocked = 40;
    save.stats = { games: 9, stars: 20, bestStreak: 3, totalTime: 500, wins: 99 };
    const { store, deps } = setup(save);
    const out = await resetProgress(store, deps);
    expect(out.message).toBe('Progress reset on every device.');
    expect(store.save.value).toMatchObject({ unlocked: 1, levels: {}, resetPending: false, progressReset: 12 });
    expect(store.save.value.stats.games).toBe(0);
    expect(store.extras.value.lessons).toEqual([]);
    expect(store.extras.value.badges).toEqual({});
    expect(store.extras.value.prefs.textSize).toBe('large');
    expect(store.settings.value.sound).toBe(false);
    expect(deps.restart).toHaveBeenCalled();
    expect(deps.sync.cancel).toHaveBeenCalled();
  });
  it('offline it still resets here and leaves the server reset for the next sync', async () => {
    const { store, deps } = setup(defaultSave(), { routes: { ...setup().deps.routes, deleteProgress: vi.fn(async () => Promise.reject({ code: 'network' })) } });
    const out = await resetProgress(store, deps);
    expect(out.message).toBe('Progress reset. Your settings are kept.');
    expect(store.save.value.resetPending).toBe(true);
  });
  it('with no online identity there is nothing to tell the server, and nothing left waiting to hit an account it joins later', async () => {
    const { store, deps } = setup(defaultSave(), {}, null);
    await resetProgress(store, deps);
    expect(deps.routes.deleteProgress).not.toHaveBeenCalled();
    expect(store.save.value.resetPending).toBe(false);
  });
  it('keeps the campaign stamp, so what is won after it is not wiped at the next launch', async () => {
    const { store, deps } = setup();
    await resetProgress(store, deps);
    expect(store.save.value.campaignVersion).toBe(3);
  });
});

describe('Delete my data', () => {
  it('removes the online dragon, then everything here including settings, extras and pictures', async () => {
    const save = defaultSave();
    save.unlocked = 12;
    const { store, deps } = setup(save);
    const out = await deleteMyData(store, deps);
    expect(out).toEqual({ ok: true, message: 'Your data was deleted.' });
    expect(deps.routes.deleteDevice).toHaveBeenCalled();
    expect(deps.cancelReminder).toHaveBeenCalled();
    expect(deps.clearStorage).toHaveBeenCalled();
    expect(deps.clearScenes).toHaveBeenCalled();
    expect(store.save.value.unlocked).toBe(1);
    expect(store.extras.value).toEqual(defaultExtras());
    expect(store.settings.value.sound).toBe(true);
    expect(deps.restart).toHaveBeenCalled();
    expect(store.save.value.campaignVersion).toBe(3);
  });
  it('a player with no online identity has nothing on the server: it still clears everything here', async () => {
    const save = defaultSave();
    save.unlocked = 12;
    const { store, deps } = setup(save, {}, null);
    expect(await deleteMyData(store, deps)).toEqual({ ok: true, message: 'Your data was deleted.' });
    expect(deps.routes.deleteDevice).not.toHaveBeenCalled();
    expect(deps.clearStorage).toHaveBeenCalled();
    expect(store.save.value.unlocked).toBe(1);
  });
  it('keeps everything when the server cannot be reached, and says what happened', async () => {
    const { store, deps } = setup(defaultSave(), { routes: { ...setup().deps.routes, deleteDevice: vi.fn(async () => Promise.reject({ code: 'network' })) } });
    expect(await deleteMyData(store, deps)).toEqual({ ok: false, message: 'Could not delete right now.' });
    expect(deps.clearStorage).not.toHaveBeenCalled();
    const gone = setup(defaultSave(), { routes: { ...setup().deps.routes, deleteDevice: vi.fn(async () => Promise.reject({ code: 'bad_auth' })) } });
    // The server no longer knows this device (deleted from another linked device): the data here still goes.
    expect(await deleteMyData(gone.store, gone.deps)).toEqual({ ok: true, message: 'Your data was deleted.' });
    expect(gone.deps.clearStorage).toHaveBeenCalled();
  });
});

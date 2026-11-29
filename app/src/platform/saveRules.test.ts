import { afterEach, describe, expect, it, vi } from 'vitest';

const SAVE = 'stinky-dragons-v2';
const DEVICE = 'stinky-dragons-device-v1';

function fakeLocalStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: unknown) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
}

async function setup(initial: Record<string, string>) {
  const ls = fakeLocalStorage(initial);
  vi.stubGlobal('localStorage', ls);
  vi.resetModules();
  const { storage } = await import('./storage');
  await storage.init();
  return { ls, storage, save: await import('./save') };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('corrupted text', () => {
  const corrupt = '{"unlocked": 7, "levels": {"1": {"done": tru';

  it('is copied to -corrupt, never rewritten at load, and the game starts fresh in memory', async () => {
    const { ls, save } = await setup({ [SAVE]: corrupt });
    expect(() => save.loadSave()).not.toThrow();
    const s = save.loadSave();
    expect(s.unlocked).toBe(1);
    expect(s.levels).toEqual({});
    expect(ls.getItem(`${SAVE}-corrupt`)).toBe(corrupt);
    expect(ls.getItem(SAVE)).toBe(corrupt);
  });

  it('an earlier -corrupt copy is not overwritten', async () => {
    const { ls, save } = await setup({ [SAVE]: corrupt, [`${SAVE}-corrupt`]: 'older copy' });
    save.loadSave();
    expect(ls.getItem(`${SAVE}-corrupt`)).toBe('older copy');
  });

  it('corrupt settings and extras fall back to defaults without throwing', async () => {
    const { save } = await setup({ 'stinky-dragons-settings-v2': '{nope', 'stinky-dragons-extra-v1': '[1,2' });
    expect(save.loadSettings().sound).toBe(true);
    expect(save.loadExtras().v).toBe(1);
  });

  it('a JSON value that is not an object counts as corrupt', async () => {
    const { ls, save } = await setup({ [SAVE]: '42' });
    expect(save.loadSave().unlocked).toBe(1);
    expect(ls.getItem(`${SAVE}-corrupt`)).toBe('42');
  });
});

describe('nothing is written before storage has loaded', () => {
  it('a slow Preferences (500 ms per read) gets no writes until init is done', async () => {
    vi.useFakeTimers();
    const map = new Map<string, string>([[SAVE, '{"unlocked":9}']]);
    const set = vi.fn(({ key, value }: { key: string; value: string }) => { map.set(key, value); return Promise.resolve(); });
    const prefs = {
      get: ({ key }: { key: string }) => new Promise((r) => setTimeout(() => r({ value: map.has(key) ? map.get(key) : null }), 500)),
      set,
      remove: () => Promise.resolve(),
    };
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { Preferences: prefs } });
    vi.stubGlobal('localStorage', fakeLocalStorage());
    vi.resetModules();
    const { storage } = await import('./storage');
    const save = await import('./save');
    const initDone = storage.init();
    expect(save.writeSave(save.loadSave())).toBe(false);
    expect(save.writeSettings(save.loadSettings())).toBe(false);
    expect(save.writeExtras(save.loadExtras())).toBe(false);
    expect(set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500 * storage.KEYS.length + 100);
    await initDone;
    expect(save.loadSave().unlocked).toBe(9);
    expect(save.writeSave(save.loadSave())).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(set).toHaveBeenCalled();
  });
});

describe('the backup copy and the never-dropped fields', () => {
  const raw = '{"unlocked":3,"levels":{},"daily":{},"streak":0,"lastDaily":"","race":{"2026-11-10":{"done":true}},"raceResult":null,"stats":{"games":1,"stars":1,"bestStreak":1,"totalTime":1,"wins":1},"progressUpdatedAt":0,"syncedStats":{"games":1,"stars":1,"bestStreak":1,"totalTime":1,"wins":1}}';

  it('copies the old save once, before the first write, and never again', async () => {
    const { ls, save } = await setup({ [SAVE]: raw });
    const s = save.loadSave();
    s.unlocked = 4;
    save.writeSave(s);
    expect(ls.getItem('stinky-dragons-v2-backup')).toBe(raw);
    s.unlocked = 5;
    save.writeSave(s);
    expect(ls.getItem('stinky-dragons-v2-backup')).toBe(raw);
    expect(JSON.parse(ls.getItem(SAVE) as string).unlocked).toBe(5);
  });

  it('a write never drops a stored race date or syncedStats; a reset may', async () => {
    const { ls, save } = await setup({ [SAVE]: raw });
    const s = save.loadSave();
    s.race = {};
    delete (s as Record<string, unknown>).syncedStats;
    save.writeSave(s);
    const kept = JSON.parse(ls.getItem(SAVE) as string);
    expect(kept.race['2026-11-10']).toEqual({ done: true });
    expect(kept.syncedStats.games).toBe(1);
    save.writeSave({ ...save.loadSave(), race: {} }, { reset: true });
    expect(JSON.parse(ls.getItem(SAVE) as string).race).toEqual({});
  });

  it('extras live under their own key and never inside the old save', async () => {
    const { ls, save } = await setup({ [SAVE]: raw });
    const extras = save.loadExtras();
    extras.lessons = ['single'];
    save.writeExtras(extras);
    expect(JSON.parse(ls.getItem('stinky-dragons-extra-v1') as string).lessons).toEqual(['single']);
    expect(ls.getItem(SAVE)).toBe(raw);
    expect(save.loadExtras().prefs.tool).toBe('tap');
  });
});

describe('extras written before the Friends Live switches', () => {
  const old = { v: 1, scenes: {}, lessons: ['single'], badges: {}, dragonCounts: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], attempts: {}, prefs: { tool: 'switch', leftHanded: true, textSize: 'large', motion: 'reduce', volume: 0.5, relaxed: true } };

  // Older extras load with the music defaults added (music on, full volume); nothing else is added and nothing is lost.
  const withMusic = { ...old, prefs: { ...old.prefs, music: true, musicVolume: 1 } };

  it('still load, with nothing added and nothing lost', async () => {
    const { save } = await setup({ 'stinky-dragons-extra-v1': JSON.stringify(old) });
    const loaded = save.loadExtras();
    expect(loaded).toEqual(withMusic);
    expect(loaded.prefs.showOnline).toBeUndefined();
    expect(loaded.prefs.allowChallenges).toBeUndefined();
    expect(loaded.friendsNoteSeen).toBeUndefined();
  });

  it('keep the new optional keys once they are written, and the old save and settings blobs are not involved', async () => {
    const first = await setup({ 'stinky-dragons-extra-v1': JSON.stringify(old) });
    const loaded = first.save.loadExtras();
    first.save.writeExtras({ ...loaded, friendsNoteSeen: true, prefs: { ...loaded.prefs, showOnline: true, allowChallenges: false } });
    expect(first.ls.getItem(SAVE)).toBeNull();
    expect(first.ls.getItem('stinky-dragons-settings-v2')).toBeNull();
    const again = await setup({ 'stinky-dragons-extra-v1': first.ls.getItem('stinky-dragons-extra-v1') as string });
    expect(again.save.loadExtras()).toEqual({ ...withMusic, friendsNoteSeen: true, prefs: { ...withMusic.prefs, showOnline: true, allowChallenges: false } });
  });
});

describe('settings and the device credential', () => {
  it('settings default to the old values and migrate vibration and dark', async () => {
    const empty = (await setup({})).save.loadSettings();
    expect(empty).toEqual({ sound: true, autoShade: true, patterns: false, haptics: true, theme: 'system', dailyReminder: false, dailyReminderTime: '17:00', settingsUpdatedAt: 0 });
    const old = (await setup({ 'stinky-dragons-settings-v2': '{"vibration":false,"dark":true,"sound":false}' })).save.loadSettings();
    expect(old.haptics).toBe(false);
    expect(old.theme).toBe('dark');
    expect(old.sound).toBe(false);
    expect('vibration' in old).toBe(false);
    expect('dark' in old).toBe(false);
  });

  const creds = '{"deviceId":"11111111-2222-4333-8444-555555555555","deviceKey":"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde","nickname":"Happy Flufftail 95"}';

  it('a real-shaped credential string survives load and save untouched', async () => {
    const { ls, save } = await setup({ [DEVICE]: creds });
    const c = save.loadCreds();
    expect(c?.nickname).toBe('Happy Flufftail 95');
    expect(save.saveCreds(c as never)).toBe(true);
    expect(ls.getItem(DEVICE)).toBe(creds);
  });

  it('a non-empty credential is never replaced by another device unless the server said bad_auth', async () => {
    const { ls, save } = await setup({ [DEVICE]: creds });
    const other = { deviceId: 'other', deviceKey: 'k', nickname: 'x' };
    expect(save.saveCreds(other)).toBe(false);
    expect(ls.getItem(DEVICE)).toBe(creds);
    expect(save.saveCreds(other, { replaceBecause: 'bad_auth' })).toBe(true);
    expect(JSON.parse(ls.getItem(DEVICE) as string).deviceId).toBe('other');
  });

  it('the same device may change its nickname; an unreadable credential is protected too', async () => {
    const a = await setup({ [DEVICE]: creds });
    const c = a.save.loadCreds();
    expect(a.save.saveCreds({ ...(c as object), nickname: 'New Name' } as never)).toBe(true);
    const b = await setup({ [DEVICE]: '{broken' });
    expect(b.save.loadCreds()).toBeNull();
    expect(b.save.saveCreds({ deviceId: 'n', deviceKey: 'k', nickname: 'x' })).toBe(false);
    expect(b.ls.getItem(DEVICE)).toBe('{broken');
  });

  it('clearing needs a reason, and a first credential saves freely', async () => {
    const { ls, save } = await setup({});
    expect(save.saveCreds({ deviceId: 'd', deviceKey: 'k', nickname: 'n' })).toBe(true);
    expect(save.clearCreds('bad_auth')).toBe(true);
    expect(ls.getItem(DEVICE)).toBeNull();
  });
});

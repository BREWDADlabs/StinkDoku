import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAMPAIGN_VERSION } from '../core/progress';
import { defaultSave } from './saveTypes';

// A full device (QuotaExceededError) must not look like a successful save.
function quotaLS(failing: { on: boolean }) {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      if (failing.on) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      m.set(k, String(v));
    },
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
}
async function boot() {
  vi.resetModules();
  const { storage } = await import('./storage');
  await storage.init();
  return { storage, save: await import('./save') };
}
const save = (unlocked: number) => ({ ...defaultSave(), campaignVersion: CAMPAIGN_VERSION, unlocked });
afterEach(() => vi.unstubAllGlobals());

describe('full storage', () => {
  it('writeSave says false when the device refused the write, and the old text stays', async () => {
    const failing = { on: false };
    vi.stubGlobal('localStorage', quotaLS(failing));
    const b = await boot();
    b.save.openSave();
    expect(b.save.writeSave(save(5))).toBe(true);
    failing.on = true;
    expect(b.save.writeSave(save(99))).toBe(false);
    expect(localStorage.getItem('stinky-dragons-v2')).toContain('"unlocked":5');
  });
  it('settings and extras writes say false too', async () => {
    vi.stubGlobal('localStorage', quotaLS({ on: true }));
    const b = await boot();
    expect(b.save.writeSettings(b.save.loadSettings())).toBe(false);
    expect(b.save.writeExtras(b.save.loadExtras())).toBe(false);
  });
  it('the session plays on from memory, and the next write after space frees up stores everything', async () => {
    const failing = { on: true };
    vi.stubGlobal('localStorage', quotaLS(failing));
    const b = await boot();
    b.save.writeSave(save(40));
    expect(b.storage.get('stinky-dragons-v2')).toContain('"unlocked":40');
    failing.on = false;
    expect(b.save.writeSave(save(41))).toBe(true);
    expect(localStorage.getItem('stinky-dragons-v2')).toContain('"unlocked":41');
  });
  it('tells the listener once per failure episode, and again after a write has gone through', async () => {
    const failing = { on: true };
    vi.stubGlobal('localStorage', quotaLS(failing));
    const b = await boot();
    const told = vi.fn();
    b.storage.onSaveError(told);
    b.save.writeSave(save(1));
    b.save.writeSave(save(2));
    b.save.writeSettings(b.save.loadSettings());
    expect(told).toHaveBeenCalledTimes(1);
    failing.on = false;
    b.save.writeSave(save(3));
    failing.on = true;
    b.save.writeSave(save(4));
    expect(told).toHaveBeenCalledTimes(2);
  });
  it('has the player-facing text', async () => {
    const { t } = await import('../brand/strings');
    expect(t('msg.deviceFull')).toBe('Your device is full, so dragons cannot save your progress right now. Free up some space, then keep playing.');
  });
});

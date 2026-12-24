import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAMPAIGN_VERSION } from '../core/progress';
import { defaultSave, type SaveV2 } from './saveTypes';

// Storage that vanishes under a running tab (browser eviction, a storage error, private-mode cleanup) is not a Delete:
// a real Delete always leaves an epoch token behind. The tab's own save is the only copy and is written back.
function fakeLS(opts: { throwOnce?: boolean } = {}) {
  const m = new Map<string, string>();
  let thrown = !opts.throwOnce;
  return {
    m,
    arm() { thrown = false; },
    getItem(k: string) {
      if (!thrown) { thrown = true; throw new Error('storage unreadable'); }
      return m.has(k) ? (m.get(k) as string) : null;
    },
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}
async function tab() {
  vi.resetModules();
  const { storage } = await import('./storage');
  await storage.init();
  const save = await import('./save');
  return { storage, save };
}
const won = (n: number): SaveV2 => ({ ...defaultSave(), campaignVersion: CAMPAIGN_VERSION, unlocked: n + 1, levels: Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { done: true, stars: 3, seconds: 60 }])) });
const stored = (): SaveV2 => JSON.parse(localStorage.getItem('stinky-dragons-v2') as string);
afterEach(() => vi.unstubAllGlobals());

describe('storage that vanishes mid-session', () => {
  it('all keys gone (save and epoch): the next write restores the full save', async () => {
    const ls = fakeLS();
    vi.stubGlobal('localStorage', ls);
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    ls.m.clear();
    expect(a.save.writeSave(won(7))).toBe(true);
    expect(stored().unlocked).toBe(8);
  });

  it('only the save key gone, epoch unchanged: the next write restores the full save', async () => {
    const ls = fakeLS();
    vi.stubGlobal('localStorage', ls);
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    a.save.writeSave({ ...won(6), resetPending: false }, { reset: true });
    a.save.writeSave(won(3));
    ls.m.delete('stinky-dragons-v2');
    expect(a.save.writeSave(won(4))).toBe(true);
    expect(stored().unlocked).toBe(5);
    expect(localStorage.getItem('stinky-dragons-epoch-v1')).not.toBeNull(); // the epoch this tab knew is back
  });

  it('a read that throws once changes nothing', async () => {
    const ls = fakeLS({ throwOnce: true });
    vi.stubGlobal('localStorage', ls);
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    ls.arm();
    expect(a.save.writeSave(won(7))).toBe(true);
    expect(stored().unlocked).toBe(8);
  });

  it('a real Delete in another tab is still never undone', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    const b = await tab(); b.save.openSave();
    a.storage.clear();
    expect(b.save.writeSave(won(7))).toBe(false);
    expect(localStorage.getItem('stinky-dragons-v2')).toBeNull();
  });
});

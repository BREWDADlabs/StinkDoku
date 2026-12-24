import { afterEach, describe, expect, it, vi } from 'vitest';
import { KEY_TAPHINT } from '../core/taphint';
import { STORAGE_KEY as LEADERBOARDS_KEY } from '../platform/leaderboardBoards';

function fakeStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null), setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
afterEach(() => vi.unstubAllGlobals());

describe('what Delete my data removes besides the managed keys', () => {
  it('the tip marker, the score queue and this tab\'s id', async () => {
    vi.stubGlobal('localStorage', fakeStore());
    vi.stubGlobal('sessionStorage', fakeStore());
    vi.resetModules();
    const { storage } = await import('../platform/storage');
    const { realIdentityDeps } = await import('./identity');
    localStorage.setItem(LEADERBOARDS_KEY, '{"queue":[1]}');
    await storage.init();
    storage.set(KEY_TAPHINT, '1');
    sessionStorage.setItem('sd-tab-id', 'tab-x');
    realIdentityDeps({} as never, () => undefined).clearStorage();
    expect(localStorage.getItem(KEY_TAPHINT)).toBeNull();
    expect(localStorage.getItem(LEADERBOARDS_KEY)).toBeNull();
    expect(sessionStorage.getItem('sd-tab-id')).toBeNull();
  });
});

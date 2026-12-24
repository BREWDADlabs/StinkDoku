import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAMPAIGN_VERSION } from '../core/progress';
import { defaultSave, type SaveV2 } from './saveTypes';

// A Reset progress or Delete my data made in one tab must not be undone by another tab that was open before it.
function fakeLS() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null), setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
async function tab() {
  vi.resetModules();
  const { storage } = await import('./storage');
  await storage.init();
  const save = await import('./save');
  return { storage, save };
}
const level = (stars: number, seconds: number) => ({ done: true, stars, seconds });
const won = (n: number): SaveV2 => ({ ...defaultSave(), campaignVersion: CAMPAIGN_VERSION, unlocked: n + 1, levels: Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), level(3, 60)])), stats: { games: n, stars: 3 * n, bestStreak: 0, totalTime: 60 * n, wins: 5 * n } });
const blank = (resetPending = false): SaveV2 => ({ ...defaultSave(), campaignVersion: CAMPAIGN_VERSION, progressReset: 0, resetPending });
const stored = (): SaveV2 => JSON.parse(localStorage.getItem('stinky-dragons-v2') as string);
afterEach(() => vi.unstubAllGlobals());

describe('a stale tab after Reset progress', () => {
  it('cannot bring the old levels back (marks unchanged, no online id)', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    const b = await tab(); b.save.openSave();
    a.save.writeSave(blank(), { reset: true });
    b.save.writeSave({ ...won(6), progressUpdatedAt: 5 });
    expect(stored().unlocked).toBe(1);
    expect(Object.keys(stored().levels)).toEqual([]);
  });
  it('cannot clear the "tell the server" flag', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    const b = await tab(); b.save.openSave();
    a.save.writeSave(blank(true), { reset: true });
    b.save.writeSave({ ...won(6), progressUpdatedAt: 5 });
    expect(stored().resetPending).toBe(true);
  });
  it('is told what is stored, and its next write merges normally', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    const b = await tab(); b.save.openSave();
    const seen: number[] = [];
    b.save.onSaveAdopted((s) => seen.push(s.unlocked));
    a.save.writeSave(blank(), { reset: true });
    expect(b.save.writeSave(won(6))).toBe(false);
    expect(seen).toEqual([1]);
    expect(b.save.writeSave({ ...blank(), unlocked: 2, levels: { '1': level(3, 50) } })).toBe(true);
    expect(stored().unlocked).toBe(2);
  });
});

describe('the tab that reset, and a second reset', () => {
  it('a tab that did the reset keeps the progress it earns afterwards', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    a.save.writeSave(blank(), { reset: true });
    a.save.writeSave({ ...blank(), unlocked: 2, levels: { '1': level(3, 50) } });
    a.save.writeSave({ ...blank(), unlocked: 3, levels: { '1': level(3, 50), '2': level(2, 70) } });
    expect(stored().unlocked).toBe(3);
  });
  it('two tabs that both reset: the second reset does not wipe what the first earned after its own', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    const b = await tab(); b.save.openSave();
    a.save.writeSave(blank(), { reset: true });
    a.save.writeSave({ ...blank(), unlocked: 2, levels: { '1': level(3, 50) } });
    b.save.writeSave(blank(true), { reset: true });
    expect(stored().unlocked).toBe(2);
    expect(stored().resetPending).toBe(true);
    // and the first tab still writes on, with the second one's reset behind it
    expect(a.save.writeSave({ ...blank(), unlocked: 3, levels: { '1': level(3, 50), '2': level(3, 40) } })).toBe(true);
    expect(stored().unlocked).toBe(3);
  });
  it('writes the reset save before the new epoch (a kill in between leaves a reset save, never an old one)', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    const order: string[] = [];
    const set = a.storage.set;
    a.storage.set = (k: string, v: unknown) => { order.push(k); set(k, v); };
    a.save.writeSave(blank(), { reset: true });
    expect(order[0]).toBe('stinky-dragons-v2');
  });
});

describe('a stale tab after Delete my data', () => {
  it('cannot bring anything back, with the key present or removed', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    const b = await tab(); b.save.openSave();
    a.storage.clear();
    expect(localStorage.getItem('stinky-dragons-v2')).toBeNull();
    expect(b.save.writeSave({ ...won(6), progressUpdatedAt: 5 })).toBe(false);
    expect(localStorage.getItem('stinky-dragons-v2')).toBeNull();
    a.save.writeSave({ ...defaultSave(), campaignVersion: CAMPAIGN_VERSION }, { reset: true });
    const c = await tab(); c.save.openSave();
    c.save.writeSave(won(1));
    b.save.writeSave({ ...won(6), progressUpdatedAt: 6 });
    expect(stored().unlocked).toBe(2);
  });
  it('a key removed with the epoch unchanged is not written back from the cache either', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab(); a.save.openSave(); a.save.writeSave(won(6));
    localStorage.removeItem('stinky-dragons-v2');
    expect(a.save.writeSave(won(6))).toBe(false);
    expect(localStorage.getItem('stinky-dragons-v2')).toBeNull();
  });
});

describe('saves from older builds', () => {
  it('a save with no epoch key loads, writes and merges as before', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(won(3)));
    const a = await tab(); expect(a.save.openSave().unlocked).toBe(4);
    const b = await tab(); b.save.openSave();
    b.save.writeSave(won(6));
    expect(a.save.writeSave({ ...won(3), progressUpdatedAt: 5 })).toBe(true);
    expect(stored().unlocked).toBe(7);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSave, type SaveV2 } from './saveTypes';

// Two tabs on one browser profile each hold their own copy of the save. A write from a tab that has not seen what the
// other one stored must never take progress away: it is merged with what is really stored.
function fakeLS() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null), setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
async function tab() {
  vi.resetModules();
  const { storage } = await import('./storage');
  await storage.init();
  return import('./save');
}
const level = (stars: number, seconds: number) => ({ done: true, stars, seconds });
const won = (n: number): SaveV2 => ({ ...defaultSave(), campaignVersion: 3, unlocked: n + 1, levels: Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), level(3, 60)])), stats: { games: n, stars: 3 * n, bestStreak: 0, totalTime: 60 * n, wins: 5 * n } });
const stored = (): SaveV2 => JSON.parse(localStorage.getItem('stinky-dragons-v2') as string);
afterEach(() => vi.unstubAllGlobals());

describe('a stale tab', () => {
  it('does not roll back the levels, unlock and stats another tab stored', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab();
    a.openSave();
    a.writeSave(won(1));
    const b = await tab();
    b.openSave();
    b.writeSave(won(6));
    a.writeSave({ ...won(1), progressUpdatedAt: 5 }); // tab A, which never saw tab B, writes again
    const s = stored();
    expect([s.unlocked, Object.keys(s.levels).length, s.stats.games, s.stats.wins]).toEqual([7, 6, 6, 30]);
    expect(s.progressUpdatedAt).toBe(5); // what tab A really changed still lands
  });
  it('keeps the better of two results for the same level, and the later streak', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab();
    a.openSave();
    a.writeSave({ ...won(2), streak: 2, lastDaily: '2026-12-01' });
    const b = await tab();
    b.openSave();
    b.writeSave({ ...won(2), levels: { '1': level(3, 40), '2': level(2, 90) }, streak: 5, lastDaily: '2026-12-04' });
    a.writeSave({ ...won(2), levels: { '1': level(2, 80), '2': level(3, 70) }, streak: 2, lastDaily: '2026-12-01' });
    const s = stored();
    expect(s.levels['1']).toEqual(level(3, 40));
    expect(s.levels['2']).toEqual(level(3, 70));
    expect([s.streak, s.lastDaily]).toEqual([5, '2026-12-04']);
  });
  it('a tab that is up to date writes exactly what it means to, so a progress reset from another device still lowers things', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab();
    a.openSave();
    a.writeSave(won(6));
    a.writeSave({ ...won(1), progressReset: 9 });
    expect([stored().unlocked, stored().progressReset]).toEqual([2, 9]);
  });
  it('a tab that is stale, but applying a server reset (a newer reset mark), is not merged back', async () => {
    vi.stubGlobal('localStorage', fakeLS());
    const a = await tab();
    a.openSave();
    a.writeSave(won(1));
    const b = await tab();
    b.openSave();
    b.writeSave(won(6));
    a.writeSave({ ...won(1), progressReset: 9 });
    expect(stored().unlocked).toBe(2);
  });
});

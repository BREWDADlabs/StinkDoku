// A save written by "Reset progress" or "Delete my data" in builds up to 1.0.3 has no campaign stamp. The first launch
// after the player has played again must not wipe what they earned since, but a save from the old web client (also
// unstamped) must still be wiped: its level numbers mean other boards.
import { afterEach, describe, expect, it, vi } from 'vitest';

const SAVE = 'stinky-dragons-v2';
const EXTRAS = 'stinky-dragons-extra-v1';

async function open(initial: Record<string, string>) {
  const map = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: unknown) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  });
  vi.resetModules();
  const { storage } = await import('./storage');
  await storage.init();
  const save = await import('./save');
  return { map, opened: save.openSave() };
}

const played = { unlocked: 4, levels: { 1: { done: true, stars: 3, seconds: 40 }, 2: { done: true, stars: 2, seconds: 70 }, 3: { done: true, stars: 3, seconds: 55 } } };
const reset103 = { ...played, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, resetPending: true, stats: { games: 3, stars: 8, bestStreak: 0, totalTime: 165, wins: 3 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 } };
const extras = { dragonCounts: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0] };

afterEach(() => vi.unstubAllGlobals());

describe('an unstamped save', () => {
  it('written by a reset in 1.0.3, on a device where this app has run, keeps what was earned since and is stamped', async () => {
    const { opened, map } = await open({ [SAVE]: JSON.stringify(reset103), [EXTRAS]: JSON.stringify(extras) });
    expect(opened.unlocked).toBe(4);
    expect(Object.keys(opened.levels)).toHaveLength(3);
    expect(JSON.parse(map.get(SAVE) as string).campaignVersion).toBe(3);
  });

  it('from the old web client (this app never ran here) is still wiped, as before', async () => {
    const { opened } = await open({ [SAVE]: JSON.stringify(played) });
    expect(opened.unlocked).toBe(1);
    expect(opened.levels).toEqual({});
  });

  it('with an older stamp is still wiped, even where this app has run', async () => {
    const { opened } = await open({ [SAVE]: JSON.stringify({ ...played, campaignVersion: 2 }), [EXTRAS]: JSON.stringify(extras) });
    expect(opened.unlocked).toBe(1);
  });
});

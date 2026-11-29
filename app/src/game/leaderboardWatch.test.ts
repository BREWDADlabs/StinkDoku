import { describe, expect, it, vi } from 'vitest';
import { todayUTC } from '../core/puzzle';
import { IDS, createLeaderboards } from '../platform/leaderboards';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { afterRace, syncAll, watchLeaderboards } from './leaderboardWatch';
import { createGameStore } from './store/store';

function setup() {
  const sent: { id: string; score: number }[] = [];
  const mem = new Map<string, string>();
  const lb = createLeaderboards({
    plugin: () => ({
      submitScore: async (arg: unknown) => (sent.push(arg as { id: string; score: number }), { ok: true }),
      showLeaderboards: async () => ({ ok: true }),
      isAvailable: async () => ({ available: true, signedIn: true }),
    }),
    storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) },
  });
  lb.markOptIn();
  const save = defaultSave();
  save.levels = { '1': { done: true, stars: 3 } as never, '2': { done: true, stars: 2 } as never };
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  return { lb, sent, store };
}
const RESULT = { accepted: true, elapsedMs: 61000, penaltyMs: 5000, adjustedMs: 66000, rank: 1, total: 1, streak: 2, bestStreak: 4, flagged: false };

describe('Game Center leaderboards wiring', () => {
  it('sends the Flames total (best stars per level) after sign-in', async () => {
    const { lb, sent, store } = setup();
    await syncAll(store, lb);
    expect(sent).toContainEqual({ id: IDS.stars, score: 5 });
  });
  it('sends the ranked race time in centiseconds and the best streak, but not a flagged result', async () => {
    const { lb, sent } = setup();
    afterRace(RESULT, todayUTC(), lb);
    await lb.flushPending();
    await vi.waitFor(() => expect(sent.length).toBe(2));
    expect(sent).toContainEqual({ id: IDS.daily, score: 6600 });
    expect(sent).toContainEqual({ id: IDS.streak, score: 4 });
    sent.length = 0;
    afterRace({ ...RESULT, flagged: true }, todayUTC(), lb);
    await lb.flushPending();
    expect(sent).toEqual([]);
  });
  it('raises the Flames score when a level is improved', async () => {
    const { lb, sent, store } = setup();
    const stop = watchLeaderboards(store, lb);
    await vi.waitFor(() => expect(sent).toContainEqual({ id: IDS.stars, score: 5 }));
    store.updateSave((s) => ({ ...s, levels: { ...s.levels, '2': { done: true, stars: 3 } as never } }));
    await vi.waitFor(() => expect(sent).toContainEqual({ id: IDS.stars, score: 6 }));
    stop();
  });
});

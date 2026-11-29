import { afterEach, describe, expect, it, vi } from 'vitest';
import * as oldFirst from '../../../test/legacy/js/firstrun.js';
import * as oldProgress from '../../../src/shared/progress.js';
import { CAMPAIGN_VERSION, PROGRESS_VERSION } from '../core/progress';

// Saves written by the old client must load here, and what this client writes back must still be what the old
// client's own functions expect. The old client's code is kept as test data in test/legacy.

// ---- helpers ------------------------------------------------------------------------------
function fakeLocalStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: unknown) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
}

/** The old client's defaults and write order (Object.assign onto defaults, then JSON.stringify). */
const stats = () => ({ games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 });
const oldDefaults = (): Record<string, unknown> => ({
  unlocked: 1, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null,
  stats: stats(), progressUpdatedAt: 0, syncedStats: stats(),
});
const oldWrite = (o: Record<string, unknown>): string => JSON.stringify(Object.assign(oldDefaults(), o));

const puzzle = { n: 5, regions: [2, 0, 0, 0, 0, 2, 2, 1, 3, 3, 2, 4, 1, 3, 3, 4, 4, 1, 1, 3, 4, 4, 1, 1, 3], solution: [1, 3, 0, 2, 4] };
const FIXTURES = {
  fresh: oldWrite({ campaignVersion: 3 }),
  mid: oldWrite({
    campaignVersion: 3, unlocked: 12,
    levels: { 1: { done: true, stars: 3, seconds: 41 }, 11: { done: true, stars: 2, seconds: 120 }, 12: { puzzle, marks: [0, 1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], hearts: 2, hintsUsed: 1, elapsed: 30, done: false } },
    daily: { '2026-11-16': { done: true, stars: 3, seconds: 90 } }, streak: 3, lastDaily: '2026-11-16',
    stats: { games: 12, stars: 30, bestStreak: 3, totalTime: 900, wins: 40 }, progressUpdatedAt: 1731800000000,
    syncedStats: { games: 10, stars: 28, bestStreak: 3, totalTime: 800, wins: 38 }, customField: { keep: 'me' },
  }),
  v2: oldWrite({ unlocked: 40, levels: { 1: { done: true, stars: 3, seconds: 20 }, 39: { done: true, stars: 1, seconds: 400 } }, campaignVersion: 2 }),
  race: oldWrite({
    campaignVersion: 3, unlocked: 5,
    race: { '2026-11-16': { startedAt: 1731800000000, serverOffset: -120, marks: [0, 2, 0], hearts: 2, hintsUsed: 1, mistakes: 1, done: false }, '2026-11-15': { done: true } },
    raceResult: { date: '2026-11-15', elapsedMs: 91000, penaltyMs: 5000, adjustedMs: 96000 },
    syncedStats: { games: 4, stars: 9, bestStreak: 2, totalTime: 300, wins: 10 },
  }),
  corrupt: '{"unlocked": 7, "levels": {"1": {"done": tru',
};
const SAVE = 'stinky-dragons-v2';

async function setup(initial: Record<string, string>) {
  const ls = fakeLocalStorage(initial);
  vi.stubGlobal('localStorage', ls);
  vi.resetModules();
  const { storage } = await import('./storage');
  await storage.init();
  const save = await import('./save');
  return { ls, storage, save };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('version constants', () => {
  it('CAMPAIGN_VERSION stays 3 and PROGRESS_VERSION stays 1', () => {
    expect(CAMPAIGN_VERSION).toBe(3);
    expect(PROGRESS_VERSION).toBe(1);
    expect(oldProgress.CAMPAIGN_VERSION).toBe(3);
  });
});

describe('fixture saves load and write back byte-identical', () => {
  for (const name of ['fresh', 'mid', 'v2', 'race'] as const) {
    it(`${name}: an unchanged save is written back unchanged`, async () => {
      const raw = FIXTURES[name];
      const { ls, save } = await setup({ [SAVE]: raw });
      expect(save.writeSave(save.loadSave())).toBe(true);
      expect(ls.getItem(SAVE)).toBe(raw);
    });
  }

  it('unknown fields are kept and the data is read as the old client reads it', async () => {
    const { save } = await setup({ [SAVE]: FIXTURES.mid });
    const s = save.loadSave();
    expect(s.customField).toEqual({ keep: 'me' });
    expect(s.unlocked).toBe(12);
    expect(s.levels['12']?.marks).toHaveLength(25);
    expect(s.syncedStats.games).toBe(10);
  });

  it('an empty store gives the defaults', async () => {
    const { save } = await setup({});
    expect(save.loadSave()).toEqual(oldDefaults());
  });
});

describe('the old functions agree on what the new code wrote', () => {
  it('resetOldCampaign, progressFromLocal and needsFirstRun give the same results', async () => {
    for (const name of ['fresh', 'mid', 'v2', 'race'] as const) {
      const raw = FIXTURES[name];
      const { ls, save } = await setup({ [SAVE]: raw });
      const opened = save.openSave();
      const written = ls.getItem(SAVE) as string;
      const oldData = Object.assign(oldDefaults(), JSON.parse(raw)) as Record<string, unknown>;
      oldProgress.resetOldCampaign(oldData as never);
      expect(JSON.parse(written), name).toEqual(oldData);
      expect(opened, name).toEqual(oldData);
      expect(oldProgress.progressFromLocal(JSON.parse(written), {}, 5), name).toEqual(oldProgress.progressFromLocal(oldData, {}, 5));
      // The old client resets first, then decides: compare with the old pipeline's own stored text.
      const oldWritten = JSON.stringify(oldData);
      expect(oldFirst.needsFirstRun((k: string) => (k === SAVE ? written : null)), name).toBe(oldFirst.needsFirstRun((k: string) => (k === SAVE ? oldWritten : null)));
      expect(written, name).toBe(oldWritten);
    }
  });

  it('a campaignVersion 2 save loses its levels once (the old rule) and keeps everything else', async () => {
    const { save } = await setup({ [SAVE]: FIXTURES.v2 });
    const s = save.openSave();
    expect(s.levels).toEqual({});
    expect(s.unlocked).toBe(1);
    expect(s.campaignVersion).toBe(3);
  });
});

import { describe, it, expect } from 'vitest';
import {
  PROGRESS_VERSION,
  defaultStats,
  mergeProgress,
  normalizeProgress,
  progressFromLocal,
  syncPayload,
  applyServerProgress,
} from '../src/shared/progress.js';

describe('mergeProgress — the "nothing is lost" rules', () => {
  it('keeps the HIGHER unlocked level', () => {
    const merged = mergeProgress({ unlocked: 3 }, { unlocked: 7 });
    expect(merged.unlocked).toBe(7);
    expect(mergeProgress({ unlocked: 9 }, { unlocked: 2 }).unlocked).toBe(9);
  });

  it('keeps the BEST stars and the FASTEST time per level', () => {
    const a = { levels: { 1: { stars: 2, seconds: 40 }, 2: { stars: 3, seconds: 30 } } };
    const b = { levels: { 1: { stars: 3, seconds: 55 }, 3: { stars: 1, seconds: 10 } } };
    const merged = mergeProgress(a, b);
    expect(merged.levels[1]).toEqual({ stars: 3, seconds: 40 }); // best stars, best time
    expect(merged.levels[2]).toEqual({ stars: 3, seconds: 30 }); // only on a
    expect(merged.levels[3]).toEqual({ stars: 1, seconds: 10 }); // only on b
  });

  it('COMBINES stats: sums the counters and maxes the best streak', () => {
    const a = { stats: { games: 5, stars: 12, bestStreak: 4, totalTime: 300, wins: 50 } };
    const b = { stats: { games: 3, stars: 7, bestStreak: 9, totalTime: 120, wins: 20 } };
    const merged = mergeProgress(a, b);
    expect(merged.stats).toEqual({ games: 8, stars: 19, bestStreak: 9, totalTime: 420, wins: 70 });
  });

  it('settings are last-write-wins by settingsUpdatedAt', () => {
    const older = { settings: { theme: 'dark' }, settingsUpdatedAt: 100 };
    const newer = { settings: { theme: 'light', sound: false }, settingsUpdatedAt: 200 };
    expect(mergeProgress(older, newer).settings).toMatchObject({ theme: 'light', sound: false });
    expect(mergeProgress(newer, older).settings).toMatchObject({ theme: 'light', sound: false });
  });

  it('is idempotent for the monotonic fields', () => {
    const blob = { unlocked: 5, levels: { 1: { stars: 3, seconds: 20 } }, stats: { games: 2 } };
    expect(mergeProgress(blob, blob)).toMatchObject({
      unlocked: 5,
      levels: { 1: { stars: 3, seconds: 20 } },
    });
  });

  it('tolerates malformed input and stamps the version', () => {
    const merged = mergeProgress(null, { unlocked: 'nope', levels: { 0: { stars: 3 }, x: {} }, stats: { games: -5 } });
    expect(merged.v).toBe(PROGRESS_VERSION);
    expect(merged.unlocked).toBe(1);
    expect(merged.levels).toEqual({});
    expect(merged.stats.games).toBe(0);
    expect(normalizeProgress(undefined).settings).toEqual({ sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system' });
  });

  it('migrates a legacy boolean `dark` setting into `theme`', () => {
    expect(normalizeProgress({ settings: { dark: true } }).settings.theme).toBe('dark');
    expect(normalizeProgress({ settings: { dark: false } }).settings.theme).toBe('system');
    // An explicit `theme` always wins over a stale `dark`.
    expect(normalizeProgress({ settings: { theme: 'light', dark: true } }).settings.theme).toBe('light');
  });
});

describe('syncPayload + applyServerProgress (delta sync)', () => {
  it('sends monotonic fields in full and stats as a delta from the baseline', () => {
    const data = { unlocked: 4, levels: { 1: { done: true, stars: 3, seconds: 20 } }, stats: { games: 5, stars: 9, bestStreak: 3, totalTime: 100, wins: 30 } };
    const settings = { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system', settingsUpdatedAt: 7 };
    const baseline = { stats: { games: 2, stars: 4, bestStreak: 3, totalTime: 40, wins: 10 } };
    const payload = syncPayload(data, settings, baseline, 123);
    expect(payload.unlocked).toBe(4);
    expect(payload.levels).toEqual({ 1: { stars: 3, seconds: 20 } });
    // Deltas only for the sum counters; bestStreak stays a max value.
    expect(payload.stats).toEqual({ games: 3, stars: 5, bestStreak: 3, totalTime: 60, wins: 20 });
    expect(payload.settingsUpdatedAt).toBe(7);
  });

  it('applying a server blob raises unlocks/stars and adopts the combined stats', () => {
    const data = { unlocked: 2, levels: { 1: { done: true, stars: 1, seconds: 90 } }, stats: { games: 1, stars: 1, bestStreak: 1, totalTime: 10, wins: 4 } };
    const settings = { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system', settingsUpdatedAt: 0 };
    const server = {
      c: 3, // current campaign version (an older server copy would be ignored, see the campaign reset tests below)
      unlocked: 6,
      levels: { 1: { stars: 3, seconds: 30 }, 2: { stars: 2, seconds: 15 } },
      stats: { games: 4, stars: 6, bestStreak: 2, totalTime: 40, wins: 18 },
      settings: { sound: false, haptics: true, autoShade: true, patterns: false, theme: 'system' },
      settingsUpdatedAt: 50,
    };
    const changed = applyServerProgress(data, settings, server);
    expect(changed).toBe(true);
    expect(data.unlocked).toBe(6);
    expect(data.levels[1]).toEqual({ done: true, stars: 3, seconds: 30 });
    expect(data.levels[2]).toEqual({ done: true, stars: 2, seconds: 15 });
    expect(data.stats).toEqual(server.stats);
    expect(data.syncedStats).toEqual(server.stats);
    expect(settings.sound).toBe(false);
    expect(settings.settingsUpdatedAt).toBe(50);
  });

  it('a fresh install (settingsUpdatedAt 0) does not clobber stored settings', () => {
    const merged = mergeProgress(
      { settings: { theme: 'dark' }, settingsUpdatedAt: 999 },
      { settings: { theme: 'light' }, settingsUpdatedAt: 0 }
    );
    expect(merged.settings.theme).toBe('dark');
    expect(merged.settingsUpdatedAt).toBe(999);
  });

  it('defaultStats is all zeros', () => {
    expect(defaultStats()).toEqual({ games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 });
  });
});

describe('campaign reset', () => {
  const old = () => ({ unlocked: 40, levels: { 1: { done: true, stars: 3, seconds: 20 }, 40: { done: true, stars: 2, seconds: 99 } }, daily: { '2026-11-05': { done: true, stars: 3, seconds: 70 } }, streak: 6, lastDaily: '2026-11-05', stats: { games: 12, stars: 20, bestStreak: 6, totalTime: 900, wins: 11 } });
  it('clears only the campaign saved under an older version, keeping daily, streak and stats', async () => {
    const { resetOldCampaign, CAMPAIGN_VERSION } = await import('../src/shared/progress.js');
    const d = old();
    expect(resetOldCampaign(d)).toBe(true);
    expect(d.levels).toEqual({});
    expect(d.unlocked).toBe(1);
    expect(d.campaignVersion).toBe(CAMPAIGN_VERSION);
    expect(d.daily['2026-11-05'].done).toBe(true);
    expect(d.streak).toBe(6);
    expect(d.stats.games).toBe(12);
  });
  it('is a one-time reset: a current save is untouched', async () => {
    const { resetOldCampaign, CAMPAIGN_VERSION } = await import('../src/shared/progress.js');
    const d = { ...old(), campaignVersion: CAMPAIGN_VERSION };
    expect(resetOldCampaign(d)).toBe(false);
    expect(d.unlocked).toBe(40);
    expect(Object.keys(d.levels)).toHaveLength(2);
  });
  it('an older server copy cannot restore old unlocks into the new campaign', async () => {
    const { applyServerProgress, CAMPAIGN_VERSION } = await import('../src/shared/progress.js');
    const data = { unlocked: 1, levels: {}, stats: {}, campaignVersion: CAMPAIGN_VERSION };
    const server = { c: 0, unlocked: 90, levels: { 5: { stars: 3, seconds: 30 } }, stats: { games: 9, stars: 9, bestStreak: 1, totalTime: 5, wins: 9 } };
    applyServerProgress(data, { settingsUpdatedAt: 0 }, server);
    expect(data.unlocked).toBe(1);
    expect(data.levels).toEqual({});
    expect(data.stats.games).toBe(9); // non-campaign data still syncs
  });
  it('a newer campaign wins a merge and the older side contributes no levels', async () => {
    const { mergeProgress, CAMPAIGN_VERSION } = await import('../src/shared/progress.js');
    const merged = mergeProgress({ c: 0, unlocked: 80, levels: { 3: { stars: 3, seconds: 9 } } }, { c: CAMPAIGN_VERSION, unlocked: 4, levels: { 2: { stars: 2, seconds: 50 } } });
    expect(merged.c).toBe(CAMPAIGN_VERSION);
    expect(merged.unlocked).toBe(4);
    expect(Object.keys(merged.levels)).toEqual(['2']);
  });
  it('the sync payload carries the campaign version', async () => {
    const { syncPayload, CAMPAIGN_VERSION } = await import('../src/shared/progress.js');
    expect(syncPayload({ campaignVersion: CAMPAIGN_VERSION, unlocked: 2, levels: {} }, {}, null, 1).c).toBe(CAMPAIGN_VERSION);
  });
});

describe('Patterns preference syncs across linked devices', () => {
  it('is carried in the blob and survives normalization', () => {
    const s = { sound: true, haptics: true, autoShade: true, patterns: true, theme: 'system', settingsUpdatedAt: 5 };
    const blob = progressFromLocal({ levels: {}, stats: {} }, s, 1);
    expect(blob.settings.patterns).toBe(true);
    expect(normalizeProgress(blob).settings.patterns).toBe(true);
  });
  it('a newer server copy turns patterns on locally, and an older one does not', () => {
    const local = { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system', settingsUpdatedAt: 5 };
    const data = { levels: {}, stats: {} };
    applyServerProgress(data, local, normalizeProgress({ settings: { patterns: true }, settingsUpdatedAt: 9 }));
    expect(local.patterns).toBe(true);
    const local2 = { ...local, patterns: false, settingsUpdatedAt: 50 };
    applyServerProgress({ levels: {}, stats: {} }, local2, normalizeProgress({ settings: { patterns: true }, settingsUpdatedAt: 9 }));
    expect(local2.patterns).toBe(false);
  });
  it('defaults to off, and the merge is last-write-wins', () => {
    expect(normalizeProgress({}).settings.patterns).toBe(false);
    const a = normalizeProgress({ settings: { patterns: true }, settingsUpdatedAt: 2 });
    const b = normalizeProgress({ settings: { patterns: false }, settingsUpdatedAt: 1 });
    expect(mergeProgress(a, b).settings.patterns).toBe(true);
    expect(mergeProgress(b, a).settings.patterns).toBe(true);
  });
});

describe('applyServerProgress keeps a game finished while a sync was in flight', () => {
  it('adds the stats gained since the request was sent on top of the server totals', async () => {
    const { applyServerProgress, normalizeProgress } = await import('../src/shared/progress.js');
    const sent = { games: 10, stars: 20, bestStreak: 2, totalTime: 500, wins: 9 };
    // The player won one more level (3 flames, 40 s) before the reply arrived.
    const data = { unlocked: 12, levels: {}, stats: { games: 11, stars: 23, bestStreak: 3, totalTime: 540, wins: 10 } };
    const server = normalizeProgress({ c: 3, unlocked: 11, stats: sent });
    applyServerProgress(data, { settingsUpdatedAt: 0 }, server, sent);
    expect(data.stats).toEqual({ games: 11, stars: 23, bestStreak: 3, totalTime: 540, wins: 10 });
    // The baseline is the server's totals, so the extra game is sent as a delta next time.
    expect(data.syncedStats).toEqual(sent);
  });
  it('without a snapshot it still takes the server totals as before', async () => {
    const { applyServerProgress, normalizeProgress } = await import('../src/shared/progress.js');
    const data = { unlocked: 1, levels: {}, stats: { games: 99, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 } };
    applyServerProgress(data, { settingsUpdatedAt: 0 }, normalizeProgress({ stats: { games: 5, stars: 1, bestStreak: 1, totalTime: 9, wins: 4 } }));
    expect(data.stats.games).toBe(5);
  });
});

describe('reset mark (r)', () => {
  const blob = (r, levels = 2) => ({ c: 3, r, unlocked: levels + 1, levels: Object.fromEntries(Array.from({ length: levels }, (_, i) => [i + 1, { stars: 3, seconds: 20 }])), stats: { games: levels, stars: levels * 3, bestStreak: 0, totalTime: 40, wins: levels } });

  it('in a sync, the blob with the older mark loses levels, unlock and stats', async () => {
    const { mergeProgress } = await import('../src/shared/progress.js');
    const merged = mergeProgress(blob(500, 1), blob(0, 9), { reset: true });
    expect(merged).toMatchObject({ r: 500, unlocked: 2 });
    expect(Object.keys(merged.levels)).toEqual(['1']);
    expect(merged.stats.games).toBe(1);
  });
  it('linking two players adds both histories whatever their marks are', async () => {
    const { mergeProgress } = await import('../src/shared/progress.js');
    const merged = mergeProgress(blob(500, 1), blob(0, 9));
    expect(merged).toMatchObject({ r: 500, unlocked: 10 });
    expect(merged.stats.games).toBe(10);
  });
  it('a blob with no mark is never treated as stale', async () => {
    const { mergeProgress, normalizeProgress } = await import('../src/shared/progress.js');
    const legacy = blob(0, 9); delete legacy.r;
    expect(normalizeProgress(legacy).r).toBeNull();
    expect(mergeProgress(blob(500, 1), legacy, { reset: true }).unlocked).toBe(10);
  });
  it('a device clears itself when the server holds a newer mark, and takes the server state', async () => {
    const { applyServerProgress, normalizeProgress, syncPayload } = await import('../src/shared/progress.js');
    const data = { unlocked: 30, levels: { 1: { done: true, stars: 3, seconds: 9 } }, stats: { games: 40, stars: 90, bestStreak: 4, totalTime: 999, wins: 39 }, daily: { '2026-11-01': { done: true } }, streak: 6, lastDaily: '2026-11-01', progressReset: 0 };
    expect(syncPayload(data, {}, null).r).toBe(0);
    const changed = applyServerProgress(data, { settingsUpdatedAt: 0 }, normalizeProgress({ c: 3, r: 700, unlocked: 2, levels: { 1: { stars: 1, seconds: 50 } }, stats: { games: 1, stars: 1, bestStreak: 0, totalTime: 50, wins: 1 } }), { ...data.stats });
    expect(changed).toBe(true);
    expect(data).toMatchObject({ unlocked: 2, progressReset: 700, streak: 0, daily: {}, stats: { games: 1 } });
    expect(data.levels).toEqual({ 1: { done: true, stars: 1, seconds: 50 } });
    expect(syncPayload(data, {}, data.syncedStats).r).toBe(700);
  });
});

describe('syncPayload sends only what the server lacks', () => {
  const data = { campaignVersion: 3, unlocked: 5, stats: {}, levels: {
    1: { done: true, stars: 3, seconds: 30 }, 2: { done: true, stars: 2, seconds: 40 },
    3: { done: true, stars: 3, seconds: 20 }, 4: { done: true, stars: 1, seconds: 90 } } };
  it('sends every level when nothing is known about the server', async () => {
    const { syncPayload } = await import('../src/shared/progress.js');
    expect(Object.keys(syncPayload(data, {}, null, 0).levels)).toHaveLength(4);
  });
  it('leaves out levels the server has as good or better, keeps new and improved ones', async () => {
    const { syncPayload } = await import('../src/shared/progress.js');
    const known = {
      1: { stars: 3, seconds: 30 }, // same: left out
      2: { stars: 1, seconds: 40 }, // server has fewer flames: sent
      3: { stars: 3, seconds: 25 }, // server is slower: sent
      // 4 is new to the server: sent
    };
    const payload = syncPayload(data, {}, null, 0, known);
    expect(Object.keys(payload.levels)).toEqual(['2', '3', '4']);
    expect(payload.unlocked).toBe(5);
  });
  it('merging the short payload into the server copy gives the same result as the full one', async () => {
    const { syncPayload, mergeProgress } = await import('../src/shared/progress.js');
    const server = { c: 3, unlocked: 3, levels: { 1: { stars: 3, seconds: 30 }, 2: { stars: 1, seconds: 40 }, 3: { stars: 3, seconds: 25 } } };
    const full = mergeProgress(server, syncPayload(data, {}, null, 0), { reset: true });
    const short = mergeProgress(server, syncPayload(data, {}, null, 0, server.levels), { reset: true });
    expect(short.levels).toEqual(full.levels);
    expect(short.unlocked).toBe(full.unlocked);
  });
});


describe('deep-review gaps: what a merge and a payload may never do', () => {
  const lvl = (stars, seconds = 60) => ({ stars, seconds });

  it('a merge never gives a level more than 3 stars, whatever a blob claims', () => {
    const merged = mergeProgress({ levels: { 1: lvl(9) } }, { levels: { 1: lvl(2) } });
    expect(merged.levels[1].stars).toBeLessThanOrEqual(3);
  });

  it('only finished levels are sent: a started or failed level has no entry in the blob', () => {
    const blob = progressFromLocal({ unlocked: 4, levels: { 1: { done: true, stars: 3, seconds: 50 }, 2: { done: false, stars: 2, seconds: 10 }, 3: {} } }, {});
    expect(Object.keys(blob.levels)).toEqual(['1']);
  });

  it('a level with no stars on file is sent as one star, and a time that is not a number as none', () => {
    const blob = progressFromLocal({ levels: { 1: { done: true, stars: 0, seconds: 'x' } } }, {});
    expect(blob.levels[1]).toEqual({ stars: 1, seconds: null });
  });

  it('the best streak on a device never falls when the server copy holds a smaller one', () => {
    const data = { unlocked: 1, levels: {}, stats: { games: 5, stars: 5, bestStreak: 9, totalTime: 5, wins: 5 } };
    applyServerProgress(data, {}, { stats: { games: 5, stars: 5, bestStreak: 2, totalTime: 5, wins: 5 } }, { ...data.stats });
    expect(data.stats.bestStreak).toBe(9);
  });
});

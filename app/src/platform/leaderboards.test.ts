/* eslint-disable max-lines, max-lines-per-function -- one file covers the whole queue: board table, sending, retries and the native wiring */
import { describe, it, expect } from 'vitest';
import {
  IDS, BOARDS, STORAGE_KEY, MAX_TRIES, MAX_AGE_MS,
  normalizeScore, isBetter, mergePending, createLeaderboards, levelStarsTotal, toBoardUnits,
  type Entry, type GameServicesPlugin, type Pending,
} from './leaderboards';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string): string => readFileSync(resolve(process.cwd(), p), 'utf8');
const doc = read('docs/GAME_CENTER_LEADERBOARDS.md');
const swift = read('ios/App/App/GameServicesPlugin.swift');
const java = read('android/app/src/main/java/com/brewdadlabs/stinkdoku/GameServicesPlugin.java');

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string): string | null => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: unknown): void => { map.set(k, String(v)); },
    removeItem: (k: string): void => { map.delete(k); },
    map,
  };
}
type Reply = { ok?: boolean; reason?: string; available?: boolean; signedIn?: boolean; platform?: string };
interface FakePlugin extends GameServicesPlugin {
  calls: unknown[];
  state: { signedIn: boolean; result: Reply };
  [key: string]: unknown;
}

// A fake native plugin whose answers can be changed per test.
function fakePlugin(over: Record<string, unknown> = {}): FakePlugin {
  const calls: unknown[] = [];
  const plugin: FakePlugin = {
    calls,
    state: { signedIn: true, result: { ok: true } },
    async isAvailable(): Promise<Reply> { return { available: true, platform: 'ios', signedIn: plugin.state.signedIn }; },
    async restoreSession(): Promise<Reply> { return { signedIn: plugin.state.signedIn }; },
    async submitScore(arg: unknown): Promise<Reply> {
      calls.push(arg);
      if (!plugin.state.signedIn) return { ok: false, reason: 'not_signed_in' };
      return plugin.state.result;
    },
    async showLeaderboards(arg: unknown): Promise<Reply> { calls.push({ show: arg }); return plugin.state.signedIn ? { ok: true } : { ok: false, reason: 'not_signed_in' }; },
    ...over,
  };
  return plugin;
}

const DAY = '2026-11-12';
const T0 = Date.parse(`${DAY}T10:00:00Z`);

interface MakeOpts {
  plugin?: GameServicesPlugin;
  storage?: ReturnType<typeof memoryStorage>;
  now?: () => number;
  optIn?: boolean;
  sendTimeoutMs?: number;
  onResume?: (fn: () => void) => (() => void) | void;
}
function make({ plugin = fakePlugin(), storage = memoryStorage(), now = () => T0, optIn = true, ...rest }: MakeOpts = {}) {
  const lb = createLeaderboards({ plugin: () => plugin, storage, now, ...rest });
  if (optIn) lb.markOptIn();
  return { lb, plugin: plugin as FakePlugin, storage };
}
const saved = (storage: { getItem(k: string): string | null }) => JSON.parse(storage.getItem(STORAGE_KEY) as string);

describe('board table (ids, order, ranges)', () => {
  it('has exactly the four ids from docs/GAME_CENTER_LEADERBOARDS.md with the agreed sort order', () => {
    expect(Object.entries(BOARDS).map(([id, b]) => [id, b.sort, b.recurring])).toEqual([
      ['com.brewdadlabs.stinkdoku.daily', 'asc', true],
      ['com.brewdadlabs.stinkdoku.streak.best', 'desc', false],
      ['com.brewdadlabs.stinkdoku.h2h.wins', 'desc', false],
      ['com.brewdadlabs.stinkdoku.stars.total', 'desc', false],
    ]);
    expect(IDS).toEqual({
      daily: 'com.brewdadlabs.stinkdoku.daily',
      streak: 'com.brewdadlabs.stinkdoku.streak.best',
      h2h: 'com.brewdadlabs.stinkdoku.h2h.wins',
      stars: 'com.brewdadlabs.stinkdoku.stars.total',
    });
    expect(Object.values(BOARDS).map(b => [b.min, b.max])).toEqual([[1, 360_000], [1, 10_000], [1, 1_000_000], [1, 100_000]]);
  });

  it('every id is documented for App Store Connect with its range', () => {
    for (const [id, b] of Object.entries(BOARDS)) {
      expect(doc).toContain(id);
      expect(doc).toContain(String(b.max).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') );
    }
  });

  it('normalizeScore rounds, and rejects junk and out-of-range values', () => {
    expect(normalizeScore(IDS.daily, 42_567.4)).toBe(42_567);
    expect(normalizeScore(IDS.daily, '61000')).toBe(61_000);
    expect(normalizeScore(IDS.daily, 0)).toBeNull();
    expect(normalizeScore(IDS.daily, 360_001)).toBeNull();
    expect(normalizeScore(IDS.daily, 360_000)).toBe(360_000);
    expect(normalizeScore(IDS.streak, -3)).toBeNull();
    expect(normalizeScore(IDS.stars, NaN)).toBeNull();
    expect(normalizeScore(IDS.stars, undefined)).toBeNull();
    expect(normalizeScore('nope', 5)).toBeNull();
  });

  it('isBetter: ascending (daily) lower wins, descending higher wins', () => {
    expect(isBetter(IDS.daily, 30_000, 40_000)).toBe(true);
    expect(isBetter(IDS.daily, 40_000, 30_000)).toBe(false);
    expect(isBetter(IDS.daily, 30_000, 30_000)).toBe(false);
    for (const id of [IDS.streak, IDS.h2h, IDS.stars]) {
      expect(isBetter(id, 9, 5)).toBe(true);
      expect(isBetter(id, 5, 9)).toBe(false);
      expect(isBetter(id, 5, 5)).toBe(false);
    }
    expect(isBetter(IDS.stars, 1, Number.NaN)).toBe(true);
  });
});

describe('levelStarsTotal (Flames board: first clears only)', () => {
  it('sums the best stars per cleared level, capped at 3 each', () => {
    expect(levelStarsTotal({ 1: { done: true, stars: 3 }, 2: { done: true, stars: 1 }, 3: { done: true, stars: 2 } })).toBe(6);
    expect(levelStarsTotal({ 1: { done: true, stars: 9 }, 2: { done: true, stars: -4 } })).toBe(3);
  });
  it('ignores levels that are not cleared and junk', () => {
    expect(levelStarsTotal({ 1: { done: false, stars: 3 }, 2: null, 3: 'x', 4: { stars: 3 } })).toBe(0);
    expect(levelStarsTotal(null)).toBe(0);
    expect(levelStarsTotal(undefined)).toBe(0);
    expect(levelStarsTotal({})).toBe(0);
  });
  it('replaying an easy level does not raise the total (stats.stars would)', () => {
    const levels = { 1: { done: true, stars: 3 } };
    const before = levelStarsTotal(levels);
    // a replay: the game keeps the best (win() uses Math.max), so the saved entry is unchanged
    levels[1] = { done: true, stars: Math.max(levels[1].stars, 1) };
    expect(levelStarsTotal(levels)).toBe(before);
    // improving a 1-star level to 3 stars is the only way a replay adds flames, and only by the improvement
    const l2 = { 2: { done: true, stars: 1 } };
    l2[2] = { done: true, stars: Math.max(l2[2].stars, 3) };
    expect(levelStarsTotal(l2)).toBe(3);
  });
});

describe('mergePending (dedupe by board id, keep the best)', () => {
  const e = (score: number, day = '', tries = 0): Entry => ({ score, day, at: 1, tries });

  it('descending boards keep the higher score', () => {
    let p: Pending = {};
    p = mergePending(p, IDS.stars, e(10));
    p = mergePending(p, IDS.stars, e(25));
    p = mergePending(p, IDS.stars, e(12));
    expect(p[IDS.stars]?.score).toBe(25);
    expect(Object.keys(p)).toEqual([IDS.stars]);
  });

  it('the ascending daily board keeps the lower time on the same day', () => {
    let p: Pending = {};
    p = mergePending(p, IDS.daily, e(60_000, DAY));
    p = mergePending(p, IDS.daily, e(45_000, DAY));
    p = mergePending(p, IDS.daily, e(90_000, DAY));
    expect(p[IDS.daily]?.score).toBe(45_000);
  });

  it('a newer day replaces an older day even with a worse time; an older day never replaces a newer one', () => {
    let p = mergePending({}, IDS.daily, e(30_000, '2026-11-11'));
    p = mergePending(p, IDS.daily, e(90_000, '2026-11-12'));
    expect(p[IDS.daily]).toMatchObject({ score: 90_000, day: '2026-11-12' });
    p = mergePending(p, IDS.daily, e(10_000, '2026-11-11'));
    expect(p[IDS.daily]?.day).toBe('2026-11-12');
  });

  it('does not mutate its input and ignores unknown boards', () => {
    const before = {};
    const after = mergePending(before, IDS.h2h, e(3));
    expect(before).toEqual({});
    expect(after[IDS.h2h]?.score).toBe(3);
    expect(mergePending(before, 'x.y', e(1))).toBe(before);
  });
});

describe('web / unsupported: a silent no-op', () => {
  it('does nothing and never throws when there is no plugin (plain web PWA)', async () => {
    const storage = memoryStorage();
    const lb = createLeaderboards({ plugin: () => undefined, storage });
    lb.markOptIn();
    expect(lb.enabled()).toBe(false);
    await expect(lb.submitScore(IDS.stars, 10)).resolves.toEqual({ status: 'noop' });
    await expect(lb.showLeaderboards()).resolves.toEqual({ ok: false, reason: 'web' });
    await expect(lb.restore()).resolves.toBe(false);
    await expect(lb.flushPending()).resolves.toMatchObject({ sent: 0 });
    expect(saved(storage).pending).toEqual({}); // nothing queued on web
  });

  it('the default instance is inert in this (web-like) test environment', async () => {
    const mod = await import('./leaderboards');
    expect(mod.lb.enabled()).toBe(false);
    await expect(mod.lb.submitScore(IDS.daily, 50_000)).resolves.toEqual({ status: 'noop' });
    await expect(mod.lb.showLeaderboards()).resolves.toMatchObject({ ok: false });
  });

  it('Android: a plugin without submitScore is a no-op; the stub answer "unavailable" never queues forever', async () => {
    const noMethod = { isAvailable: async () => ({ available: false }) };
    const a = make({ plugin: noMethod });
    expect(a.lb.enabled()).toBe(false);
    await expect(a.lb.submitScore(IDS.stars, 3)).resolves.toEqual({ status: 'noop' });
    const stub = fakePlugin({ async submitScore() { return { ok: false, reason: 'unavailable' }; } });
    const b = make({ plugin: stub });
    const r = await b.lb.submitScore(IDS.stars, 3);
    expect(r.status).toBe('queued'); // kept (no try counted) ...
    expect(saved(b.storage).pending[IDS.stars].tries).toBe(0); // ... but never grows or burns tries
  });

  it('does nothing until the player has signed in via Settings (opt-in)', async () => {
    const { lb, plugin, storage } = make({ optIn: false });
    expect(lb.enabled()).toBe(false);
    await expect(lb.submitScore(IDS.stars, 5)).resolves.toEqual({ status: 'noop' });
    await expect(lb.showLeaderboards()).resolves.toEqual({ ok: false, reason: 'not_signed_in' });
    expect(plugin.calls).toEqual([]);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('rejects invalid ids and scores without touching the plugin', async () => {
    const { lb, plugin } = make();
    expect(await lb.submitScore('bad.id', 5)).toEqual({ status: 'invalid' });
    expect(await lb.submitScore(IDS.streak, 0)).toEqual({ status: 'invalid' });
    expect(await lb.submitScore(IDS.daily, 'abc')).toEqual({ status: 'invalid' });
    expect(plugin.calls).toEqual([]);
  });
});

describe('sending', () => {
  it('sends an integer score to the plugin with the board id and records it as sent', async () => {
    const { lb, plugin, storage } = make();
    expect(await lb.submitScore(IDS.daily, 71_234.6, { day: DAY })).toEqual({ status: 'sent' });
    expect(plugin.calls).toEqual([{ id: IDS.daily, score: 7_123 }]); // 71 234.6 ms -> 7 123 cs (ELAPSED_TIME_CENTISECOND)
    expect(saved(storage).pending).toEqual({});
    expect(saved(storage).sent[IDS.daily]).toEqual({ score: 7_123, day: DAY });
  });

  it('does not resend a score that is not better than the last one sent (descending)', async () => {
    const { lb, plugin } = make();
    await lb.submitScore(IDS.stars, 40);
    expect(await lb.submitScore(IDS.stars, 40)).toEqual({ status: 'skipped' });
    expect(await lb.submitScore(IDS.stars, 30)).toEqual({ status: 'skipped' });
    expect(await lb.submitScore(IDS.stars, 41)).toEqual({ status: 'sent' });
    expect(plugin.calls.map((c) => (c as { score: number }).score)).toEqual([40, 41]);
  });

  it('daily (ascending): only a lower time on the same day is resent; a new day always sends', async () => {
    let t = T0;
    const { lb, plugin } = make({ now: () => t });
    await lb.submitScore(IDS.daily, 60_000, { day: DAY });
    expect(await lb.submitScore(IDS.daily, 70_000, { day: DAY })).toEqual({ status: 'skipped' });
    expect(await lb.submitScore(IDS.daily, 50_000, { day: DAY })).toEqual({ status: 'sent' });
    t = Date.parse('2026-11-13T09:00:00Z');
    expect(await lb.submitScore(IDS.daily, 99_000, { day: '2026-11-13' })).toEqual({ status: 'sent' }); // new day: a worse time still sends
    expect(plugin.calls.map((c) => (c as { score: number }).score)).toEqual([6_000, 5_000, 9_900]);
  });

  it('serializes quick back-to-back submits (no lost update)', async () => {
    const { lb, plugin } = make();
    plugin.state.signedIn = false;
    await Promise.all([lb.submitScore(IDS.h2h, 1), lb.submitScore(IDS.h2h, 3), lb.submitScore(IDS.h2h, 2), lb.submitScore(IDS.streak, 4)]);
    plugin.state.signedIn = true;
    await lb.flushPending();
    expect(plugin.calls.slice(-2)).toEqual([{ id: IDS.streak, score: 4 }, { id: IDS.h2h, score: 3 }]); // BOARDS order, best score each
  });
});

describe('offline / signed-out queue: persistence and retries', () => {
  it('queues while signed out (no try burned), persists, and sends on the next launch', async () => {
    const storage = memoryStorage();
    const first = make({ storage });
    first.plugin.state.signedIn = false;
    expect(await first.lb.submitScore(IDS.stars, 12)).toEqual({ status: 'queued' });
    expect(await first.lb.submitScore(IDS.daily, 55_000, { day: DAY })).toEqual({ status: 'queued' });
    const q = saved(storage).pending;
    expect(q[IDS.stars]).toMatchObject({ score: 12, tries: 0 });
    expect(q[IDS.daily]).toMatchObject({ score: 5_500, day: DAY, tries: 0 });

    // "Next launch": a brand-new instance reading the same storage, now signed in.
    const second = make({ storage, optIn: false });
    expect(second.lb.enabled()).toBe(true); // opt-in survived
    expect(await second.lb.restore()).toBe(true);
    expect(second.plugin.calls).toEqual([{ id: IDS.daily, score: 5_500 }, { id: IDS.stars, score: 12 }]);
    expect(saved(storage).pending).toEqual({});
  });

  it('keeps only the best queued score per board while offline', async () => {
    const { lb, plugin, storage } = make();
    plugin.state.signedIn = false;
    await lb.submitScore(IDS.daily, 80_000, { day: DAY });
    await lb.submitScore(IDS.daily, 62_000, { day: DAY });
    await lb.submitScore(IDS.daily, 70_000, { day: DAY });
    await lb.submitScore(IDS.stars, 5);
    await lb.submitScore(IDS.stars, 9);
    await lb.submitScore(IDS.stars, 7);
    const p = saved(storage).pending;
    expect(p[IDS.daily]?.score).toBe(6_200);
    expect(p[IDS.stars]?.score).toBe(9);
    expect(Object.keys(p).sort()).toEqual([IDS.daily, IDS.stars].sort());
  });

  it('retries a failed send on the next flush and counts the try', async () => {
    const { lb, plugin, storage } = make();
    plugin.state.result = { ok: false, reason: 'error' };
    expect(await lb.submitScore(IDS.streak, 6)).toEqual({ status: 'queued' });
    expect(saved(storage).pending[IDS.streak].tries).toBe(1);
    plugin.state.result = { ok: true };
    expect(await lb.flushPending()).toEqual({ sent: 1, pending: 0 });
    expect(plugin.calls.map((c) => (c as { score: number }).score)).toEqual([6, 6]);
  });

  it('drops an entry after MAX_TRIES real failures', async () => {
    const { lb, plugin, storage } = make();
    plugin.state.result = { ok: false, reason: 'error' };
    await lb.submitScore(IDS.streak, 6);
    for (let i = 0; i < MAX_TRIES + 2; i++) await lb.flushPending();
    expect(saved(storage).pending).toEqual({});
    expect(plugin.calls.length).toBe(MAX_TRIES);
  });

  it('drops entries older than MAX_AGE_MS', async () => {
    let t = T0;
    const { lb, plugin, storage } = make({ now: () => t });
    plugin.state.signedIn = false;
    await lb.submitScore(IDS.stars, 8);
    t += MAX_AGE_MS + 1000;
    plugin.state.signedIn = true;
    await lb.flushPending();
    expect(saved(storage).pending).toEqual({});
    expect(plugin.calls.length).toBe(1); // only the first, signed-out attempt; the stale entry was dropped, not resent
  });

  it('drops a queued daily score once the UTC day has rolled over (it would land on the wrong board)', async () => {
    let t = T0;
    const { lb, plugin, storage } = make({ now: () => t });
    plugin.state.signedIn = false;
    await lb.submitScore(IDS.daily, 48_000, { day: DAY });
    await lb.submitScore(IDS.stars, 3);
    const attempts = plugin.calls.filter((c) => (c as { id?: string }).id === IDS.daily).length;
    t = Date.parse('2026-11-13T00:00:01Z');
    plugin.state.signedIn = true;
    await lb.flushPending();
    expect(plugin.calls.filter((c) => (c as { id?: string }).id === IDS.daily).length).toBe(attempts); // never resent on the new day
    expect(saved(storage).pending).toEqual({});
    expect(saved(storage).sent[IDS.stars].score).toBe(3);
  });

  it('flushes when the app resumes (init wires the resume callback)', async () => {
    let resume = () => {};
    const unsub = () => { resume = () => {}; };
    const { lb, plugin } = make();
    plugin.state.signedIn = false;
    await lb.submitScore(IDS.h2h, 2);
    const off = lb.init(fn => { resume = fn; return unsub; });
    plugin.state.signedIn = true;
    resume();
    await new Promise(r => setTimeout(r, 10));
    expect(plugin.calls.filter((c) => (c as { id?: string }).id === IDS.h2h).length).toBe(2);
    expect(typeof off).toBe('function');
    off();
  });

  it('restore() uses restoreSession when isAvailable reports signed out, and flushes on success', async () => {
    const { lb, plugin } = make();
    plugin.state.signedIn = false;
    await lb.submitScore(IDS.stars, 4);
    plugin.isAvailable = async () => ({ available: true, signedIn: false });
    plugin.restoreSession = async () => { plugin.state.signedIn = true; return { signedIn: true }; };
    expect(await lb.restore()).toBe(true);
    expect(plugin.calls.at(-1)).toEqual({ id: IDS.stars, score: 4 });
  });

  it('never throws or rejects when the plugin throws, rejects, hangs or returns junk', async () => {
    const cases = [
      { async submitScore() { throw new Error('boom'); } },
      { submitScore() { throw new Error('sync boom'); } },
      { submitScore: () => Promise.reject(new Error('nope')) },
      { submitScore: () => Promise.resolve(undefined) },
      { submitScore: () => Promise.resolve('wat') },
      { submitScore: () => new Promise(() => {}) }, // never resolves
    ];
    for (const over of cases) {
      const { lb } = make({ plugin: fakePlugin(over), sendTimeoutMs: 20 });
      const r = await lb.submitScore(IDS.daily, 51_000, { day: DAY });
      expect(r.status).toBe('queued');
      await expect(lb.flushPending()).resolves.toBeDefined();
      await expect(lb.restore()).resolves.toBeDefined();
    }
  });

  it('survives corrupt or unavailable storage', async () => {
    const corrupt = memoryStorage({ [STORAGE_KEY]: '{not json' });
    const a = make({ storage: corrupt, optIn: false });
    expect(a.lb.enabled()).toBe(false);
    const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
    const lb = createLeaderboards({ plugin: () => fakePlugin(), storage: throwing });
    lb.markOptIn();
    await expect(lb.submitScore(IDS.stars, 1)).resolves.toEqual({ status: 'noop' });
    expect(() => lb.clearAll()).not.toThrow();
  });

  it('clearAll forgets the queue and the opt-in', async () => {
    const { lb, plugin, storage } = make();
    plugin.state.signedIn = false;
    await lb.submitScore(IDS.stars, 2);
    lb.clearAll();
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    expect(lb.enabled()).toBe(false);
  });
});

describe('showLeaderboards', () => {
  it('opens all boards, or one board by id, and reports not_signed_in', async () => {
    const { lb, plugin } = make();
    expect(await lb.showLeaderboards()).toEqual({ ok: true, reason: undefined });
    expect(await lb.showLeaderboards(IDS.daily)).toMatchObject({ ok: true });
    expect(await lb.showLeaderboards('bogus')).toMatchObject({ ok: true });
    expect(plugin.calls).toEqual([{ show: {} }, { show: { id: IDS.daily } }, { show: {} }]);
    plugin.state.signedIn = false;
    expect(await lb.showLeaderboards()).toEqual({ ok: false, reason: 'not_signed_in' });
  });
});

describe('wiring contract (JS <-> native plugins)', () => {
  it('both native plugins register the same four JS-facing leaderboard methods', () => {
    for (const m of ['restoreSession', 'submitScore', 'showLeaderboards']) {
      expect(swift).toContain(`CAPPluginMethod(name: "${m}"`);
      expect(swift).toContain(`@objc func ${m}(`);
      expect(java).toContain(`public void ${m}(PluginCall call)`);
    }
    expect(swift).toContain('GKLeaderboard.submitScore(');
    expect(swift).toContain('GKGameCenterViewController');
  });
});

describe('daily board units (App Store Connect has no millisecond format, so the board is in centiseconds)', () => {
  it('converts ms to centiseconds for the daily board only', () => {
    expect(BOARDS[IDS.daily]?.unitMs).toBe(10);
    expect(toBoardUnits(IDS.daily, 61_000)).toBe(6_100);
    expect(toBoardUnits(IDS.streak, 7)).toBe(7);
    expect(normalizeScore(IDS.daily, toBoardUnits(IDS.daily, 3_600_000))).toBe(360_000);
    expect(normalizeScore(IDS.daily, toBoardUnits(IDS.daily, 3_600_010))).toBeNull();
    expect(normalizeScore(IDS.daily, toBoardUnits(IDS.daily, 4))).toBeNull(); // rounds to 0 cs
  });
});

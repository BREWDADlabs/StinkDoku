// Scrapbook pictures, lessons seen, badges, the dragon counts and the two layout preferences travel in an optional `extras`
// part of the progress blob. The rules below are checked on BOTH copies of the sync code (the Worker's src/shared/progress.js
// and the client's core/progress*.ts), and the two are compared on random data. The part is left out when empty, so a blob
// without it (every blob build 50 to 52 sends or stores) behaves exactly as before and is never emptied by a merge.
/* eslint-disable @typescript-eslint/no-explicit-any -- the two copies are compared through one loosely typed view of their API */
import { describe, expect, it } from 'vitest';
import * as shared from '../../../src/shared/progress.js';
import * as tsProgress from './progress';
import * as tsLocal from './progressLocal';
import { hashString, rng } from './rng';

type Impl = {
  normalizeProgress: (x: unknown) => Record<string, any>;
  mergeProgress: (a: unknown, b: unknown, o?: { reset?: boolean }) => Record<string, any>;
  progressFromLocal: (data: unknown, settings: unknown, now?: number, extras?: unknown) => Record<string, any>;
  syncPayload: (data: unknown, settings: unknown, baseline: unknown, now?: number, known?: unknown, extras?: unknown) => Record<string, any>;
  applyServerProgress: (data: any, settings: any, blob: unknown, sent?: unknown, ext?: unknown) => boolean;
};
const impls: [string, Impl][] = [
  ['server copy', shared as unknown as Impl],
  ['client copy', { ...tsProgress, ...tsLocal } as unknown as Impl],
];
const zeros = (): number[] => Array(10).fill(0);
const counts = (...n: number[]): number[] => [...n, ...zeros()].slice(0, 10);

describe.each(impls)('extras in the progress blob: %s', (_name, P) => {
  it('a blob without extras has no extras after normalize or merge, and is the same as before', () => {
    const old = { unlocked: 4, levels: { 1: { stars: 3, seconds: 20 } }, stats: { games: 2 } };
    expect('extras' in P.normalizeProgress(old)).toBe(false);
    expect('extras' in P.mergeProgress(old, { unlocked: 9 })).toBe(false);
  });
  it('normalize keeps good ids, drops bad ones, pads the counts to ten and coerces the preferences', () => {
    const x = P.normalizeProgress({ extras: { scenes: { 'balloon-house': { first: '2026-11-02', level: 12 }, 'bad id!': { first: 'x', level: 1 }, nope: 5 }, lessons: ['single', 'single', 'bad id!', 7], badges: { 'first-level': '2026-11-01', '': 'x' }, counts: [3, -2, 'x', 4.9], prefs: { leftHanded: 1, relaxed: 0 }, prefsUpdatedAt: 50 } }).extras;
    expect(x.scenes).toEqual({ 'balloon-house': { first: '2026-11-02', level: 12 } });
    expect(x.lessons).toEqual(['single']);
    expect(x.badges).toEqual({ 'first-level': '2026-11-01' });
    expect(x.counts).toEqual(counts(3, 0, 0, 4));
    expect(x.prefs).toEqual({ leftHanded: true, relaxed: false });
    expect(x.prefsUpdatedAt).toBe(50);
  });
  it('merge: scenes, lessons and badges are unions; an earlier first-seen date wins; counts are summed', () => {
    const a = { extras: { scenes: { s1: { first: '2026-11-05', level: 30 }, s2: { first: '2026-11-01', level: 5 } }, lessons: ['single'], badges: { b1: '2026-11-04' }, counts: counts(2, 1) } };
    const b = { extras: { scenes: { s1: { first: '2026-11-03', level: 20 } }, lessons: ['line', 'single'], badges: { b1: '2026-11-09', b2: '2026-11-10' }, counts: counts(1, 0, 5) } };
    const m = P.mergeProgress(a, b).extras;
    expect(m.scenes).toEqual({ s1: { first: '2026-11-03', level: 20 }, s2: { first: '2026-11-01', level: 5 } });
    expect(m.lessons).toEqual(['line', 'single']);
    expect(m.badges).toEqual({ b1: '2026-11-04', b2: '2026-11-10' });
    expect(m.counts).toEqual(counts(3, 1, 5));
    expect(P.mergeProgress(b, a).extras).toEqual(m); // commutative
  });
  it('merge: the newer preference stamp wins, and with no newer stamp a preference turned on is kept', () => {
    const newer = { extras: { prefs: { leftHanded: false, relaxed: true }, prefsUpdatedAt: 200 } };
    const older = { extras: { prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 100 } };
    expect(P.mergeProgress(older, newer).extras.prefs).toEqual({ leftHanded: false, relaxed: true });
    expect(P.mergeProgress(newer, older).extras.prefs).toEqual({ leftHanded: false, relaxed: true });
    const a = { extras: { prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 0 } };
    const b = { extras: { prefs: { leftHanded: false, relaxed: true }, prefsUpdatedAt: 0 } };
    expect(P.mergeProgress(a, b).extras.prefs).toEqual({ leftHanded: true, relaxed: true });
  });
  it('an old client\'s blob (no extras) merged into stored extras never drops them', () => {
    const stored = { unlocked: 3, extras: { scenes: { s1: { first: '2026-11-05', level: 3 } }, lessons: ['single'], badges: { b1: '2026-11-04' }, counts: counts(7), prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 80 } };
    const delta = { unlocked: 5, stats: { games: 1 } };
    for (const m of [P.mergeProgress(stored, delta, { reset: true }), P.mergeProgress(delta, stored, { reset: true })]) {
      expect(m.unlocked).toBe(5);
      expect(m.extras).toEqual(P.normalizeProgress(stored).extras);
    }
  });
  it('a reset clears the stale side\'s scenes, lessons, badges and counts but keeps its preferences; an older campaign keeps extras', () => {
    const stale = { r: 1, extras: { scenes: { s1: { first: '2026-11-05', level: 3 } }, lessons: ['single'], badges: { b1: '2026-11-04' }, counts: counts(7), prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 5 } };
    const fresh = { r: 2, extras: { lessons: ['line'] } };
    const m = P.mergeProgress(stale, fresh, { reset: true }).extras;
    expect(m.scenes).toEqual({});
    expect(m.lessons).toEqual(['line']);
    expect(m.badges).toEqual({});
    expect(m.counts).toEqual(zeros());
    expect(m.prefs).toEqual({ leftHanded: true, relaxed: false });
    const oldCampaign = { c: 1, unlocked: 40, extras: { lessons: ['single'] } };
    expect(P.mergeProgress(oldCampaign, { c: 3 }).extras.lessons).toEqual(['single']);
  });
});

describe.each(impls)('the device side: %s', (_name, P) => {
  const local = { scenes: { s1: { first: '2026-11-05', level: 3 } }, lessons: ['single', 'line'], badges: { b1: '2026-11-04' }, dragonCounts: counts(5, 2), prefs: { leftHanded: true, relaxed: false, textSize: 'large' }, prefsUpdatedAt: 90, syncedCounts: counts(3) };
  it('progressFromLocal maps the extras (only the two preferences), and leaves the part out when none are given', () => {
    const b = P.progressFromLocal({}, {}, 7, local);
    expect(b.extras).toEqual({ scenes: { s1: { first: '2026-11-05', level: 3 } }, lessons: ['line', 'single'], badges: { b1: '2026-11-04' }, counts: counts(5, 2), prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 90 });
    expect('extras' in P.progressFromLocal({}, {}, 7)).toBe(false);
  });
  it('syncPayload sends the counts as a delta from the last server totals, never below zero', () => {
    const p = P.syncPayload({}, {}, {}, 7, null, local);
    expect(p.extras.counts).toEqual(counts(2, 2));
    const p2 = P.syncPayload({}, {}, {}, 7, null, { ...local, syncedCounts: counts(9, 9) });
    expect(p2.extras.counts).toEqual(zeros());
  });
  it('a reply with no extras (an older Worker) changes nothing about the local extras', () => {
    const ext = { extras: structuredClone(local), sentCounts: counts(5, 2) };
    P.applyServerProgress({ unlocked: 1, levels: {}, stats: {} }, {}, { unlocked: 2, c: 3 }, null, ext);
    expect(ext.extras).toEqual(local);
  });
  it('a reply with extras unions scenes, lessons and badges, folds the counts around what was sent, and moves the baseline', () => {
    const ext = { extras: structuredClone(local), sentCounts: counts(5, 2) };
    ext.extras.dragonCounts = counts(6, 2, 1); // one more placed while the request was out
    const reply = { c: 3, extras: { scenes: { s1: { first: '2026-11-02', level: 2 }, s9: { first: '2026-11-08', level: 9 } }, lessons: ['chain'], badges: { b1: '2026-11-04', b5: '2026-11-07' }, counts: counts(8, 4) } };
    const changed = P.applyServerProgress({ unlocked: 1, levels: {}, stats: {} }, {}, reply, null, ext);
    expect(changed).toBe(true);
    expect(ext.extras.scenes).toEqual({ s1: { first: '2026-11-02', level: 2 }, s9: { first: '2026-11-08', level: 9 } });
    expect(ext.extras.lessons).toEqual(['single', 'line', 'chain']);
    expect(ext.extras.badges).toEqual({ b1: '2026-11-04', b5: '2026-11-07' });
    expect(ext.extras.dragonCounts).toEqual(counts(9, 4, 1)); // the server's totals plus what came after the send
    expect(ext.extras.syncedCounts).toEqual(counts(8, 4));
  });
  it('a newer server preference replaces the local one; an equal stamp keeps a preference that is on', () => {
    const ext = { extras: { ...structuredClone(local), prefsUpdatedAt: 50 }, sentCounts: null };
    P.applyServerProgress({ unlocked: 1, levels: {}, stats: {} }, {}, { c: 3, extras: { prefs: { leftHanded: false, relaxed: true }, prefsUpdatedAt: 60 } }, null, ext);
    expect(ext.extras.prefs).toMatchObject({ leftHanded: false, relaxed: true, textSize: 'large' });
    expect(ext.extras.prefsUpdatedAt).toBe(60);
    const eq = { extras: { ...structuredClone(local), prefsUpdatedAt: 0 }, sentCounts: null };
    P.applyServerProgress({ unlocked: 1, levels: {}, stats: {} }, {}, { c: 3, extras: { prefs: { leftHanded: false, relaxed: true }, prefsUpdatedAt: 0 } }, null, eq);
    expect(eq.extras.prefs).toMatchObject({ leftHanded: true, relaxed: true });
  });
  it('a reset made on another device clears the local scenes, lessons, badges and counts but not the preferences', () => {
    const ext = { extras: structuredClone(local), sentCounts: counts(5, 2) };
    const data = { unlocked: 9, levels: {}, stats: {}, progressReset: 1 };
    P.applyServerProgress(data, {}, { c: 3, r: 2, extras: { counts: zeros() } }, null, ext);
    expect(ext.extras.scenes).toEqual({});
    expect(ext.extras.lessons).toEqual([]);
    expect(ext.extras.badges).toEqual({});
    expect(ext.extras.dragonCounts).toEqual(zeros());
    expect(ext.extras.prefs).toMatchObject({ leftHanded: true });
  });
});

describe('the two copies agree on random extras', () => {
  const random = rng(hashString('extras-parity'));
  const int = (n: number): number => Math.floor(random() * n);
  const date = (): string => `2026-11-${String(1 + int(28)).padStart(2, '0')}`;
  const ids = ['s1', 's2', 's3', 'balloon-house', 'b1', 'b2', 'single', 'line', 'reach', 'set', 'chain', 'bad id!', ''];
  const pick = (): string => ids[int(ids.length)] as string;
  const extras = (): Record<string, unknown> => ({
    scenes: Object.fromEntries(Array.from({ length: int(4) }, () => [pick(), { first: date(), level: random() < 0.8 ? int(300) : null }])),
    lessons: Array.from({ length: int(5) }, pick),
    badges: Object.fromEntries(Array.from({ length: int(4) }, () => [pick(), date()])),
    counts: Array.from({ length: int(12) }, () => int(50) - (random() < 0.1 ? 60 : 0)),
    prefs: { leftHanded: random() < 0.5, relaxed: random() < 0.5 },
    prefsUpdatedAt: random() < 0.3 ? 0 : int(500),
  });
  const blob = (): Record<string, unknown> => ({ c: 3, r: random() < 0.3 ? int(3) : null, unlocked: 1 + int(50), stats: { games: int(9), wins: int(40) }, ...(random() < 0.85 ? { extras: extras() } : {}) });
  it('normalize and merge, with and without reset, on 300 random pairs', () => {
    const [, A] = impls[0] as [string, Impl];
    const [, B] = impls[1] as [string, Impl];
    for (let i = 0; i < 300; i++) {
      const a = blob();
      const b = blob();
      expect(B.normalizeProgress(a), `normalize ${i}`).toEqual(A.normalizeProgress(a));
      expect(B.mergeProgress(a, b), `merge ${i}`).toEqual(A.mergeProgress(a, b));
      expect(B.mergeProgress(a, b, { reset: true }), `reset ${i}`).toEqual(A.mergeProgress(a, b, { reset: true }));
    }
  });
  it('progressFromLocal, syncPayload and applyServerProgress on 300 random devices', () => {
    const [, A] = impls[0] as [string, Impl];
    const [, B] = impls[1] as [string, Impl];
    for (let i = 0; i < 300; i++) {
      const local = { ...extras(), dragonCounts: extras().counts, syncedCounts: random() < 0.5 ? undefined : counts(int(9)) };
      const data = { unlocked: 1 + int(20), levels: {}, stats: { games: int(5) }, progressReset: int(3) };
      expect(B.progressFromLocal(data, {}, 5, local), `local ${i}`).toEqual(A.progressFromLocal(data, {}, 5, local));
      expect(B.syncPayload(data, {}, {}, 5, null, local), `payload ${i}`).toEqual(A.syncPayload(data, {}, {}, 5, null, local));
      const reply = blob();
      const extA = { extras: structuredClone(local), sentCounts: random() < 0.7 ? counts(int(5)) : null };
      const extB = structuredClone(extA);
      const dA = structuredClone(data);
      const dB = structuredClone(data);
      const rA = A.applyServerProgress(dA, {}, reply, null, extA);
      const rB = B.applyServerProgress(dB, {}, reply, null, extB);
      expect(rB, `apply result ${i}`).toBe(rA);
      expect(dB, `apply data ${i}`).toEqual(dA);
      expect(extB, `apply extras ${i}`).toEqual(extA);
    }
  });
});

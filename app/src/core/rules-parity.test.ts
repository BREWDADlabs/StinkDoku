import { describe, expect, it } from 'vitest';
import * as oldCalendar from '../../../test/legacy/js/calendar.js';
import * as oldProgress from '../../../src/shared/progress.js';
import * as oldTiers from '../../../test/legacy/js/tiers.js';
import { calendarDays, calendarMonth, untilNextDaily } from './calendar';
import { mergeProgress, normalizeProgress } from './progress';
import { applyServerProgress, progressFromLocal, syncPayload } from './progressLocal';
import { hashString, rng } from './rng';
import { TUTORIAL_TIER, tierEndCard, tierProgress } from './tiers';

// Differential tests: on seeded random inputs these TypeScript modules give the same results as the JavaScript
// they must agree with: the server's src/shared/progress.js and the legacy client in test/legacy/js. This is the
// proof that the merge and sync rules do not drift apart.
const oldSync = oldProgress.syncPayload as (...args: unknown[]) => unknown;
const oldApply = oldProgress.applyServerProgress as (...args: unknown[]) => boolean;
const random = rng(hashString('rules-parity'));
const int = (n: number): number => Math.floor(random() * n);
const maybe = <T>(value: T): T | undefined => (random() < 0.8 ? value : undefined);

function randomBlob(): Record<string, unknown> {
  const levels: Record<string, unknown> = {};
  for (let i = 0; i < int(8); i++) levels[String(1 + int(30))] = { stars: int(5) - 1, seconds: maybe(int(300)) ?? null };
  return {
    c: int(4),
    r: random() < 0.3 ? null : int(3) * 100,
    unlocked: int(40),
    levels,
    stats: { games: int(50), stars: int(100), bestStreak: int(9), totalTime: int(5000), wins: int(60) },
    settings: { sound: random() < 0.5, haptics: random() < 0.5, theme: ['light', 'dark', 'system', 'x'][int(4)], dark: random() < 0.5 },
    settingsUpdatedAt: int(5),
    updatedAt: int(100),
  };
}

function randomLocal(): Record<string, unknown> {
  const levels: Record<string, unknown> = {};
  for (let i = 0; i < int(8); i++) levels[String(1 + int(30))] = { done: random() < 0.8, stars: int(4), seconds: maybe(int(300)) };
  return {
    campaignVersion: int(4),
    progressReset: int(3) * 100,
    unlocked: int(40),
    levels,
    stats: { games: int(50), stars: int(100), bestStreak: int(9), totalTime: int(5000), wins: int(60) },
  };
}

describe('progress rules equal the server copy (src/shared/progress.js)', () => {
  it('normalizeProgress and mergeProgress (with and without reset) on 300 random pairs', () => {
    for (let i = 0; i < 300; i++) {
      const a = randomBlob();
      const b = randomBlob();
      expect(normalizeProgress(a), `normalize ${i}`).toEqual(oldProgress.normalizeProgress(a));
      expect(mergeProgress(a, b), `merge ${i}`).toEqual(oldProgress.mergeProgress(a, b));
      expect(mergeProgress(a, b, { reset: true }), `merge reset ${i}`).toEqual(oldProgress.mergeProgress(a, b, { reset: true }));
    }
  });

  it('progressFromLocal and syncPayload on 300 random saves', () => {
    for (let i = 0; i < 300; i++) {
      const data = randomLocal();
      const settings = { sound: random() < 0.5, settingsUpdatedAt: int(5) };
      const baseline = random() < 0.5 ? randomBlob() : null;
      const known = random() < 0.5 ? (normalizeProgress(randomBlob()).levels as Record<string, { stars: number; seconds: number | null }>) : null;
      expect(progressFromLocal(data, settings, 7), `local ${i}`).toEqual(oldProgress.progressFromLocal(data, settings, 7));
      expect(syncPayload(data, settings, baseline, 9, known), `sync ${i}`).toEqual(
        oldSync(data, settings, baseline, 9, known),
      );
    }
  });

  it('applyServerProgress changes the save and returns the same as the old code', () => {
    for (let i = 0; i < 300; i++) {
      const dataA = randomLocal();
      const dataB = structuredClone(dataA);
      const settingsA: Record<string, unknown> = { sound: true, settingsUpdatedAt: int(5) };
      const settingsB = structuredClone(settingsA);
      const blob = randomBlob();
      const sent = random() < 0.5 ? { games: int(50), stars: int(50), bestStreak: 0, totalTime: int(500), wins: int(30) } : null;
      const a = applyServerProgress(dataA, settingsA, blob, sent);
      const b = oldApply(dataB, settingsB, blob, sent);
      expect(a, `changed ${i}`).toBe(b);
      expect(dataA, `data ${i}`).toEqual(dataB);
      expect(settingsA, `settings ${i}`).toEqual(settingsB);
    }
  });
});

describe('calendar and tiers equal the legacy code', () => {
  it('calendarDays, calendarMonth and untilNextDaily', () => {
    const played = { '2026-11-02': 3, '2026-11-05': true, '2026-10-20': 2 };
    expect(calendarDays('2026-11-10', played)).toEqual(oldCalendar.calendarDays('2026-11-10', played));
    for (const off of [0, -1, -5, -20, 3]) {
      expect(calendarMonth('2026-11-10', played, off)).toEqual(oldCalendar.calendarMonth('2026-11-10', played, off));
    }
    for (const t of ['2026-11-05T20:48:00Z', '2026-11-05T23:59:30Z', '2026-11-06T00:00:00Z']) {
      expect(untilNextDaily(Date.parse(t))).toEqual(oldCalendar.untilNextDaily(Date.parse(t)));
    }
  });

  // Unlike the legacy code, the tutorial (stored levels 1 to 10) is its own section here and levels are named from
  // stored level 11 (numbering.ts). What is counted is the same: the same stored levels, the same flames.
  it('tier progress adds up to the old code; the tutorial and the first tier together are the old first tier', () => {
    const levels: Record<number, { done: boolean; stars: number }> = {};
    for (let l = 1; l <= 400; l++) if (random() < 0.7) levels[l] = { done: true, stars: 1 + int(3) };
    for (let t = 1; t < 5; t++) expect(tierProgress(t, levels)).toEqual(oldTiers.tierProgress(t, levels));
    const old = oldTiers.tierProgress(0, levels);
    const tutorial = tierProgress(TUTORIAL_TIER, levels);
    const first = tierProgress(0, levels);
    expect(tutorial.done + first.done).toBe(old.done);
    expect(tutorial.flames + first.flames).toBe(old.flames);
    for (const l of [25, 60, 105, 160]) expect(tierEndCard(l, levels)?.kind, `card ${l}`).toBe(oldTiers.tierEndCard(l, levels)?.kind);
  });
});

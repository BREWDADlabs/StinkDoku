import { describe, it, expect } from 'vitest';
import {
  hasProgress, needsFirstRun, progressReason, saveShowsPlay, levelAfterLink,
  KEY_SAVE, KEY_SETTINGS, KEY_SEEN_HOW, KEY_SYNCED, KEY_DEVICE, KEY_SUDOKU, KEY_SUDOKU_TESTING,
} from './firstrun';
import { KEYS } from '../platform/storage';
import { resetOldCampaign, defaultStats } from './progress';
import * as old from '../../../test/legacy/js/firstrun.js';

const reader = (obj: Record<string, string>) => (key: string) => (key in obj ? (obj[key] as string) : null);
const json = (x: unknown) => JSON.stringify(x);

// What a fresh install writes by itself on its first launch (resetOldCampaign stamps the save).
function bootStampedSave() {
  const data = { unlocked: 1, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: defaultStats(), progressUpdatedAt: 0, syncedStats: defaultStats() };
  resetOldCampaign(data);
  return json(data);
}

describe('first screen: a fresh install opens into the walkthrough', () => {
  it('nothing stored at all', () => {
    expect(needsFirstRun(reader({}))).toBe(true);
    expect(progressReason(reader({}))).toBeNull();
  });
  it('empty strings and an empty save are still new', () => {
    expect(needsFirstRun(reader({ [KEY_SAVE]: '', [KEY_SEEN_HOW]: '', [KEY_SUDOKU]: '{}', [KEY_SETTINGS]: '{}' }))).toBe(true);
    expect(needsFirstRun(reader({ [KEY_SAVE]: '{}' }))).toBe(true);
    expect(needsFirstRun(reader({ [KEY_SAVE]: 'null' }))).toBe(true);
  });
  it('the save that boot stamps by itself does not count as play', () => {
    expect(needsFirstRun(reader({ [KEY_SAVE]: bootStampedSave() }))).toBe(true);
  });
  it('a read that throws is treated as empty, not as a crash', () => {
    expect(needsFirstRun(() => { throw new Error('storage blocked'); })).toBe(true);
  });
  it('only API-base developer override present is still new', () => {
    expect(needsFirstRun(reader({ 'stinky-api-base': 'http://localhost:8787/api/v1' }))).toBe(true);
  });
});

describe('first screen: a returning player never sees the first-run flow', () => {
  const returning = {
    'seen-walkthrough flag only': { [KEY_SEEN_HOW]: '1' },
    'linked device flag only (never won a level)': { [KEY_SYNCED]: '1' },
    'device account only (credential, empty save)': { [KEY_DEVICE]: json({ deviceId: 'd1', deviceKey: 'k', nickname: 'Ember' }), [KEY_SAVE]: bootStampedSave() },
    'device credential that no longer parses': { [KEY_DEVICE]: '{oops' },
    'levels unlocked past 1': { [KEY_SAVE]: json({ unlocked: 7, levels: {} }) },
    'one finished level': { [KEY_SAVE]: json({ unlocked: 1, levels: { 1: { done: true, stars: 3, seconds: 40 } } }) },
    'only an in-progress board': { [KEY_SAVE]: json({ unlocked: 1, levels: { 1: { done: false, marks: [2, 0] } } }) },
    'stats only (campaign cleared, stats kept)': { [KEY_SAVE]: json({ unlocked: 1, levels: {}, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 4 } }) },
    'synced stats baseline only': { [KEY_SAVE]: json({ unlocked: 1, syncedStats: { stars: 12 } }) },
    'daily history only': { [KEY_SAVE]: json({ unlocked: 1, daily: { '2026-11-09': { done: true } } }) },
    'daily streak only': { [KEY_SAVE]: json({ streak: 3 }) },
    'last daily date only': { [KEY_SAVE]: json({ lastDaily: '2026-11-10' }) },
    'race history only': { [KEY_SAVE]: json({ race: { '2026-11-10': { startedAt: 1 } } }) },
    'race result only': { [KEY_SAVE]: json({ raceResult: { date: '2026-11-10' } }) },
    'server progress merged in': { [KEY_SAVE]: json({ progressUpdatedAt: 1760000000000 }) },
    'Daily Sudoku history only': { [KEY_SUDOKU]: json({ '2026-11-10': { easy: { done: true } } }) },
    'Daily Sudoku tester switch only': { [KEY_SUDOKU_TESTING]: '1' },
    'settings only (changed a toggle)': { [KEY_SETTINGS]: json({ sound: false, settingsUpdatedAt: 5 }) },
    'save present but corrupt': { [KEY_SAVE]: '{"unlocked":' },
    'old campaign save (levels dropped on load, stats kept)': { [KEY_SAVE]: json({ unlocked: 40, campaignVersion: 1, levels: { 1: { done: true, stars: 2 } }, stats: { wins: 9 } }) },
    'everything cleared except the walkthrough flag': { [KEY_SEEN_HOW]: '1', [KEY_SAVE]: '', [KEY_DEVICE]: '' },
    'everything cleared except the device account': { [KEY_DEVICE]: json({ deviceId: 'd' }) },
  };
  for (const [name, stored] of Object.entries(returning)) {
    it(name, () => {
      expect(hasProgress(reader(stored))).toBe(true);
      expect(needsFirstRun(reader(stored))).toBe(false);
    });
  }
  it('every key the check reads is one the storage adapter owns, so Delete my data resets it too', () => {
    for (const key of [KEY_SAVE, KEY_SETTINGS, KEY_SEEN_HOW, KEY_SYNCED, KEY_DEVICE, KEY_SUDOKU, KEY_SUDOKU_TESTING]) expect(KEYS).toContain(key);
  });
  it('names the evidence', () => {
    expect(progressReason(reader({ [KEY_SYNCED]: '1' }))).toBe('synced');
    expect(progressReason(reader({ [KEY_SAVE]: json({ unlocked: 2 }) }))).toBe('campaign-or-stats');
  });
  it('saveShowsPlay tolerates odd shapes', () => {
    expect(saveShowsPlay('[]')).toBe(false);
    expect(saveShowsPlay('5')).toBe(false);
    expect(saveShowsPlay(json({ unlocked: '3' }))).toBe(true);
    expect(saveShowsPlay(json({ unlocked: 'x', stats: { wins: -2 } }))).toBe(false);
    expect(saveShowsPlay(undefined)).toBe(false);
  });
});

describe('first screen: after linking from the first card', () => {
  const level1 = { mode: 'campaign', level: 1 };
  it('opens the linked player\'s own level when the board is untouched', () => {
    expect(levelAfterLink(level1, 14, false)).toBe(14);
  });
  it('stays put when nothing was unlocked, when a board was started, or off the campaign', () => {
    expect(levelAfterLink(level1, 1, false)).toBeNull();
    expect(levelAfterLink(level1, 14, true)).toBeNull();
    expect(levelAfterLink({ mode: 'daily', level: 1 }, 14, false)).toBeNull();
    expect(levelAfterLink(null, 14, false)).toBeNull();
    expect(levelAfterLink(level1, 'x', false)).toBeNull();
  });
});

describe('equals the legacy firstrun.js (test/legacy/js)', () => {
  it('progressReason and needsFirstRun agree on many stored combinations', () => {
    const samples = ['', '{}', 'null', '[]', '{"unlocked":3}', '{"levels":{"1":{"done":true}}}', '{broken', '1', '{"stats":{"wins":2}}', '{"theme":"dark"}'];
    const keys = [KEY_SAVE, KEY_SETTINGS, KEY_SEEN_HOW, KEY_SYNCED, KEY_DEVICE, KEY_SUDOKU, KEY_SUDOKU_TESTING];
    for (let mask = 0; mask < 200; mask++) {
      const stored: Record<string, string> = {};
      keys.forEach((k, i) => {
        const pick = samples[(mask * 7 + i * 3) % samples.length] as string;
        if ((mask >> i) & 1) stored[k] = pick;
      });
      const read = reader(stored);
      expect(progressReason(read), JSON.stringify(stored)).toBe(old.progressReason(read));
      expect(needsFirstRun(read)).toBe(old.needsFirstRun(read));
    }
  });
});

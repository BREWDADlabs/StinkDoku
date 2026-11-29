import { describe, it, expect } from 'vitest';
import { levelSize } from './puzzle';
import { isMilestoneLevel } from './milestones';
import { TIERS, TUTORIAL_TIER, tierIndexOf, tierOf, tierProgress, flamesSummary, tierSubline, mapTiers, unlockLevelFor, previewLine, tierLevels, lockedCount, lockedLine, tierEndCard, type Tier } from './tiers';

const done = (stars: number, seconds = 60) => ({ done: true, stars, seconds });

describe('tier boundaries', () => {
  it('match the board sizes the game generates; the first tier starts after the ten tutorial levels (stored 11)', () => {
    expect(TIERS.map(t => [t.size, t.first, t.last])).toEqual([[5, 11, 25], [6, 26, 60], [7, 61, 105], [8, 106, 160], [9, 161, null]]);
    expect(TIERS.map(t => t.count)).toEqual([15, 35, 45, 55, null]);
    expect(TIERS.map(t => t.label)).toEqual(['5×5', '6×6', '7×7', '8×8', '9×9']);
  });
  it('ranges are written in the numbers the player sees: stored 11 is Level 1', () => {
    expect(TIERS.map(t => t.range)).toEqual(['1–15', '16–50', '51–95', '96–150', '151+']);
    expect([TUTORIAL_TIER.first, TUTORIAL_TIER.last, TUTORIAL_TIER.count, TUTORIAL_TIER.label]).toEqual([1, 10, 10, 'Tutorial']);
    expect(TIERS.at(-1)?.endless).toBe(true);
  });
  it('agree with levelSize for every level, including far into the endless tier', () => {
    for (const level of [11, 12, 25, 26, 60, 61, 105, 106, 160, 161, 250, 251, 399, 400, 1000, 99999]) {
      const t = tierOf(level);
      expect(t.size, `level ${level}`).toBe(levelSize(level));
      expect(level >= t.first && (t.last === null || level <= t.last)).toBe(true);
    }
  });
  it('treats bad input as the first tier', () => {
    expect(tierIndexOf(0)).toBe(0);
    expect(tierIndexOf(-5)).toBe(0);
    expect(tierIndexOf(NaN)).toBe(0);
  });
});

describe('tier progress and flames', () => {
  it('counts only finished levels and sums their flames, defaulting to one', () => {
    const levels = { 5: done(3), 11: done(3), 12: done(2), 13: { done: true }, 14: { done: false, stars: 3, marks: [] }, 26: done(3) };
    const p = tierProgress(0, levels);
    expect(p).toMatchObject({ done: 3, count: 15, flames: 6, maxFlames: 45, complete: false, perfect: false });
    expect(tierProgress(TUTORIAL_TIER, levels)).toMatchObject({ done: 1, count: 10, flames: 3, maxFlames: 30 });
    expect(tierProgress(1, levels)).toMatchObject({ done: 1, count: 35, flames: 3, maxFlames: 105 });
  });
  it('flags a cleared and a perfect tier', () => {
    const levels: Record<number, ReturnType<typeof done>> = {};
    for (let l = 11; l <= 25; l++) levels[l] = done(3);
    expect(tierProgress(0, levels)).toMatchObject({ complete: true, perfect: true, flames: 45 });
    levels[17] = done(1);
    expect(tierProgress(0, levels)).toMatchObject({ complete: true, perfect: false, flames: 43 });
  });
  it('the endless tier has no total', () => {
    const p = tierProgress(4, { 161: done(2), 162: done(3), 400: done(1) });
    expect(p).toMatchObject({ done: 3, count: null, flames: 6, maxFlames: null, complete: false });
    expect(flamesSummary(p)).toBe('6 flames');
    expect(tierSubline(4, p)).toBe('Levels 151+ · 3 done');
  });
  it('survives a missing or malformed levels map', () => {
    for (const bad of [undefined, null, 5, 'x']) expect(tierProgress(0, bad)).toMatchObject({ done: 0, flames: 0 });
  });
  it('writes the header text', () => {
    const p = tierProgress(0, { 11: done(3), 12: done(1) });
    expect(flamesSummary(p)).toBe('4 of 45 flames');
    expect(tierSubline(0, p)).toBe('Levels 1–15 · 2 of 15 done');
    expect(flamesSummary({ flames: 1, maxFlames: null, done: 0, count: null, complete: false, perfect: false })).toBe('1 flame');
  });
});

describe('map: open tiers and the single padlock preview', () => {
  const names = (u: number) => { const m = mapTiers(u); return [m.open.map(t => t.label), m.preview && m.preview.label]; };
  it('a fresh player sees tier 1 and one padlock for 6x6', () => {
    expect(names(1)).toEqual([['5×5'], '6×6']);
  });
  it('the next tier opens when its first level is unlocked (earned by finishing the level before it)', () => {
    expect(names(25)).toEqual([['5×5'], '6×6']);
    expect(names(26)).toEqual([['5×5', '6×6'], '7×7']);
  });
  it('never shows more than one locked tier, and none once in the endless tier', () => {
    for (let u = 1; u <= 300; u++) {
      const m = mapTiers(u);
      expect(m.open.length + 1).toBeGreaterThanOrEqual(1);
      expect(m.open.every(t => t.first <= u || t.index === 0)).toBe(true); // the first tier shows (empty) during the tutorial
      if (m.preview) expect(m.preview.first).toBeGreaterThan(u);
      expect(m.preview ? m.preview.index : TIERS.length).toBe(m.open.length);
    }
    expect(names(161)).toEqual([['5×5', '6×6', '7×7', '8×8', '9×9'], null]);
    expect(names(5000)[1]).toBeNull();
  });
  it('the padlock says which level opens it, and the first tier needs nothing', () => {
    expect(unlockLevelFor(0)).toBeNull();
    expect(unlockLevelFor(1)).toBe(25);
    expect(unlockLevelFor(4)).toBe(160);
    expect(previewLine(1)).toBe('Levels 16–50. Finish level 15 to unlock.');
    expect(previewLine(TIERS[2] as Tier)).toBe('Levels 51–95. Finish level 50 to unlock.');
    expect(previewLine(0)).toBe('Levels 1–15. Finish the tutorial to unlock.');
  });
  it('draws tiles only for levels the player has unlocked; the locked rest collapses to one count line', () => {
    expect(tierLevels(0, 1)).toEqual([]); // still in the tutorial
    expect(tierLevels(TUTORIAL_TIER, 4)).toEqual([1, 2, 3, 4]);
    expect(tierLevels(TUTORIAL_TIER, 40)).toHaveLength(10);
    expect(lockedLine(0, 1)).toBe('15 more levels to unlock');
    expect(tierLevels(0, 11)).toEqual([11]);
    expect(lockedCount(0, 11)).toBe(14);
    expect(lockedLine(0, 11)).toBe('14 more levels to unlock');
    expect(tierLevels(1, 40)[0]).toBe(26);
    expect(tierLevels(1, 40).at(-1)).toBe(40);
    expect(tierLevels(1, 40)).toHaveLength(15);
    expect(lockedLine(1, 40)).toBe('20 more levels to unlock');
    expect(lockedLine(1, 59)).toBe('1 more level to unlock');
  });
  it('a tier the player has finished (or the one just opened) is counted correctly', () => {
    expect(tierLevels(0, 30)).toHaveLength(15);
    expect(lockedLine(0, 30)).toBe('');
    expect(lockedLine(0, 25)).toBe('');
    expect(tierLevels(1, 26)).toEqual([26]);
    expect(lockedCount(1, 26)).toBe(34);
  });
  it('the endless tier draws up to the player and never shows a locked count', () => {
    expect(tierLevels(4, 161)).toEqual([161]);
    expect(tierLevels(4, 200).at(-1)).toBe(200);
    expect(tierLevels(4, 200)).toHaveLength(40);
    expect(lockedLine(4, 200)).toBe('');
  });
});

describe('end-of-tier and milestone card', () => {
  it('appears on exactly the milestone levels', () => {
    for (let l = 1; l <= 400; l++) expect(Boolean(tierEndCard(l, {})), `level ${l}`).toBe(isMilestoneLevel(l));
    expect(tierEndCard(0, {})).toBeNull();
    expect(tierEndCard(2.5, {})).toBeNull();
  });
  it('is a tier-end card on the last level of each size, pointing at the next tier', () => {
    const levels: Record<number, ReturnType<typeof done>> = {};
    for (let l = 11; l <= 25; l++) levels[l] = done(l % 2 ? 3 : 2);
    const c = tierEndCard(25, levels);
    expect(c?.kind).toBe('tierEnd');
    expect(c?.title).toBe('5×5 levels complete!');
    expect(c?.text).toContain('levels 1–15');
    expect(c?.text).toContain('38 of 45 flames');
    expect(c?.nextText).toContain('6×6');
    expect(c?.nextText).toContain('level 16');
    expect(c?.nextLevel).toBe(26); // the stored number is unchanged
    expect(c?.button).toBe('Play level 16');
    for (const l of [60, 105, 160]) expect(tierEndCard(l, {})?.kind).toBe('tierEnd');
  });
  it('is a progress card on every 25th level as the player counts them (stored 35 is Level 25)', () => {
    expect(isMilestoneLevel(35)).toBe(true);
    expect(isMilestoneLevel(50)).toBe(false);
    const mid = tierEndCard(35, { 26: done(3), 35: done(1) });
    expect(mid?.kind).toBe('milestone');
    expect(mid?.title).toBe('Level 25 done!');
    expect(mid?.text).toContain('2 of 35 6×6 levels finished');
    expect(mid?.nextLevel).toBe(36);
    expect(mid?.button).toBe('Play level 26');
    expect(tierEndCard(185, { 185: done(2) })?.text).toBe('1 level finished in the 9×9 levels, 2 flames so far.');
    expect(tierEndCard(185, { 185: done(2), 186: done(3) })?.text).toContain('2 levels finished');
  });
  it('the endless tier never ends and has no "next tier"', () => {
    const c = tierEndCard(210, { 210: done(3) });
    expect(c?.kind).toBe('milestone');
    expect(c?.nextTier).toBeNull();
  });
  it('uses the words level and flames, not den, puzzle or any purchase wording', () => {
    const all = [];
    for (let l = 1; l <= 400; l++) { const c = tierEndCard(l, { [l]: done(3) }); if (c) all.push(c.title, c.text, c.nextText, c.button); }
    for (const t of TIERS) all.push(previewLine(t.index === 0 ? 1 : t));
    const text = all.join(' ');
    expect(text).not.toMatch(/\bden|puzzle|buy|purchase|unlock for|tip\b|\$|skip/i);
  });
});

describe('map tiles and the locked count', () => {
  it('tiles never run ahead of `unlocked`, and tiles + locked count always add up to the tier', () => {
    for (let u = 1; u <= 170; u++) for (const t of TIERS) {
      if (t.first > u) { expect(tierLevels(t, u)).toEqual([]); continue; }
      expect(tierLevels(t, u).every(l => l <= u)).toBe(true);
      if (!t.endless) expect(tierLevels(t, u).length + lockedCount(t, u)).toBe(t.count);
    }
  });
});

describe('tutorial cards', () => {
  it('the tutorial has two cards: after its first level, and when it is finished', () => {
    const first = tierEndCard(1, { 1: done(3) });
    expect(first?.kind).toBe('milestone');
    expect(first?.title).toBe('Your first level is done!');
    expect(first?.text).toContain('The tutorial has 10 short levels');
    expect(first?.button).toBe('Play tutorial 2');
    const levels: Record<number, ReturnType<typeof done>> = {};
    for (let l = 1; l <= 10; l++) levels[l] = done(3);
    const end = tierEndCard(10, levels);
    expect(end?.kind).toBe('tierEnd');
    expect(end?.title).toBe('Tutorial complete!');
    expect(end?.text).toContain('30 of 30 flames');
    expect(end?.nextText).toContain('5×5 has 15 levels');
    expect(end?.nextLevel).toBe(11);
    expect(end?.button).toBe('Play level 1');
    for (const l of [2, 5, 9, 11]) expect(tierEndCard(l, {})).toBeNull();
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAnimator } from './anim';
import { slotKey, slotsWith, stageSlot, winSlotsOf, type AnimData, type Clip } from './animMath';
import { REGION_SLOTS, STAGE_STEP, artKey, artSlot, paletteSlot, slotOfArtKey, slotsOfKeys } from './artSlots';
import { DRAGONS, dragonSlot, dragonSrc, dragonStem, ownAnim } from './dragons';
import { VOICES } from './voices';
import { slotLabel, slotList } from '../game/review/reviewMath';
import { winFrameDragon, winFrameLayers } from '../game/art';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;
const clip = (img: string): Clip => ({ img, cols: 1, rows: 1, cell: 192, seq: [[0, 100]], loop: false, ms: 100, anchor: [96, 186] });

/** Animation data an earlier version shipped: the pocket dragon under key '10' with its old file names, and no '08'. */
function keyTenData(): AnimData {
  const older = JSON.parse(JSON.stringify(anim).replaceAll('dragon-08-mint-gold', 'dragon-10-periwinkle-gold')) as AnimData;
  older.slots['10'] = older.slots['08'] as AnimData['slots'][string];
  delete older.slots['08'];
  return older;
}

/** Animation data of the first versions: ten dragons, the serpent under key '08' and the pocket dragon under '10'. */
function tenDragonData(): AnimData {
  const older = keyTenData();
  older.slots['08'] = { body: 'pink', clips: Object.fromEntries(['idle', 'placed', 'sleep', 'cheer', 'sit-down', 'fly-in', 'blink'].map((c) => [c, clip(`dragon-08-mint-pink_${c}.webp`)])) };
  return older;
}

const animatorOn = (data: unknown, asked: string[]): ReturnType<typeof createAnimator> =>
  createAnimator({ fetchImpl: async () => ({ ok: true, json: async () => data }), decode: async (src) => (asked.push(src), true), now: () => 0, requestFrame: () => 0, cancelFrame: () => undefined });

describe('the art number of a colored area', () => {
  it('is the palette slot + 1 for all nine: 01 to 09 with no gap', () => {
    expect(REGION_SLOTS).toBe(9);
    expect(Array.from({ length: REGION_SLOTS }, (_, s) => artSlot(s))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(REGION_SLOTS).toBeLessThan(STAGE_STEP); // an art slot and a young stage's key never collide
  });

  it('wraps at nine, so no region index ever reaches a tenth dragon', () => {
    expect([0, 7, 8, 9, 10, 17, 18, -1, -9].map(paletteSlot)).toEqual([0, 7, 8, 0, 1, 8, 0, 8, 0]);
    expect([Number.NaN, Infinity, 2.9].map(paletteSlot)).toEqual([0, 0, 2]);
    expect(dragonSlot).toBe(paletteSlot);
    expect([0, 6, 7, 8, 9, 16].map(artSlot)).toEqual([1, 7, 8, 9, 1, 8]);
  });

  it('turns a slot into its anim.json key and back, young stages too (the key of a stage is the adult key + 10 per stage)', () => {
    expect(Array.from({ length: REGION_SLOTS }, (_, s) => artKey(s))).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
    expect(slotKey).toBe(artKey);
    expect([stageSlot(2, 2), stageSlot(2, 3), stageSlot(2, 4)].map(artKey)).toEqual(['13', '23', '33']); // the shipped young stages of 03
    expect([stageSlot(7, 2), stageSlot(7, 4), stageSlot(8, 3)].map(artKey)).toEqual(['18', '38', '29']);
    for (let stage = 1; stage <= 4; stage++) for (let s = 0; s < REGION_SLOTS; s++) expect(slotOfArtKey(artKey(stageSlot(s, stage)))).toBe(stageSlot(s, stage));
    expect(['08', '09', '13', '18', '23', '33'].map(slotOfArtKey)).toEqual([7, 8, 12, 17, 22, 32]);
    for (const key of ['13', '23', '33']) expect(anim.slots[key], key).toBeTruthy();
  });

  it('a slot that is no dragon has no key, and an old or odd key has no slot', () => {
    expect([9, 19, -1].map(artKey)).toEqual(['00', '00', '00']);
    expect(anim.slots['00']).toBeUndefined();
    // '10' was the pocket dragon's key in earlier data; with nine dragons numbered 01 to 09 it is nobody's, like '20', '30' and '40'
    expect(['10', '20', '30', '40', '00', '', 'x', '-3', '1.5'].map(slotOfArtKey)).toEqual([null, null, null, null, null, null, null, null, null]);
    expect(slotsOfKeys(['10', '08', '03', '13', 'x', '01'])).toEqual([0, 2, 7, 12]);
  });
});

describe('everything that names a dragon uses the same number', () => {
  it('the still, the name and the animation of each area are the same dragon', () => {
    DRAGONS.forEach((d, i) => {
      expect(d.slot, d.file).toBe(i + 1);
      expect(d.file).toBe(`dragon-${artKey(i)}-${d.region}-${d.accent}.webp`); // dragon-NN-<region>-<accent>
      expect(dragonSrc(i)).toBe(`art/dragons/${dragonStem(i)}.webp`);
      const clips = Object.values(anim.slots[slotKey(i)]?.clips ?? {});
      expect(clips.length, d.file).toBeGreaterThan(0);
      for (const c of clips) expect(c.img.startsWith(`${dragonStem(i)}_`), c.img).toBe(true);
    });
    expect(VOICES).toHaveLength(REGION_SLOTS);
    expect(VOICES.map((v) => v.name)).toEqual(['Edwin', 'Winifred', 'Theodore', 'Gus', 'Stanley', 'Beatrice', 'Walter', 'Loretta', 'Silas']);
    expect([DRAGONS[7]?.region, DRAGONS[7]?.accent, DRAGONS[7]?.trait, DRAGONS[7]?.flaw]).toEqual(['mint', 'gold', 'The one who celebrates.', 'Needs the applause.']);
  });

  it('the shipped animation data has the nine under 01 to 09 and is read whole', () => {
    expect(Object.keys(anim.slots).filter((k) => Number(k) <= 10)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
    expect(slotsWith(anim, 'blink')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(slotList(anim).filter((s) => s < STAGE_STEP)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(winSlotsOf(anim)).toHaveLength(9);
    expect(ownAnim(anim)).toEqual(anim);
    expect(JSON.stringify(anim)).not.toMatch(/dragon-10|periwinkle-gold|mint-pink/);
  });

  it('the review page and the win frame name dragons by art number', () => {
    expect([slotLabel(7), slotLabel(8), slotLabel(12)]).toEqual(['08 Loretta', '09 Silas', '13 Theodore (hatchling)']);
    expect(Array.from({ length: 9 }, (_, i) => winFrameDragon(i + 1))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(winFrameLayers(winFrameDragon(8))[0]).toBe('art/ui/win-dragon-08-behind.webp');
  });
});

describe('a copy of anim.json kept from an older version', () => {
  it('with the pocket dragon under key 10 and no 08: nothing breaks, the eighth dragon shows its still, the others animate', async () => {
    const older = keyTenData();
    expect(older.slots['08']).toBeUndefined();
    expect(slotsWith(older, 'blink')).toEqual([0, 1, 2, 3, 4, 5, 6, 8]);
    expect(winSlotsOf(older)).not.toContain(7);
    expect(slotList(older).filter((s) => s < STAGE_STEP)).toEqual([0, 1, 2, 3, 4, 5, 6, 8]);
    const asked: string[] = [];
    const a = animatorOn(older, asked);
    expect(await a.load()).toBe(true);
    expect(a.canAnimate(7)).toBe(false); // Dragon.tsx then draws dragonSrc(7), the still under its new name
    expect(a.rest(7, 'idle')).toBeNull();
    expect(await a.want(7, 'placed')).toBe(false);
    expect(dragonSrc(7)).toBe('art/dragons/dragon-08-mint-gold.webp');
    expect(a.canAnimate(6)).toBe(true);
    expect(a.rest(8, 'idle')?.src).toBe('art/anim/dragon-09-apricot-lime_idle.webp');
    expect(asked.filter((s) => /dragon-10|periwinkle-gold/.test(s))).toEqual([]); // no file under an old name is asked for
  });

  it('with ten dragons (the serpent under 08): the eighth area never shows the serpent or asks for its sheets', async () => {
    const older = tenDragonData();
    expect(Object.keys(ownAnim(older).slots)).not.toContain('08');
    const asked: string[] = [];
    const a = animatorOn(older, asked);
    expect(await a.load()).toBe(true);
    expect(a.canAnimate(7)).toBe(false);
    expect(a.rest(7, 'idle')).toBeNull();
    expect(a.winSlots()).not.toContain(7);
    expect(a.canAnimate(0)).toBe(true);
    expect(asked.filter((s) => /mint-pink|dragon-10|periwinkle-gold/.test(s))).toEqual([]);
  });

  it('data that is not animation data at all is refused without a crash', async () => {
    for (const bad of [{}, { slots: null }, { slots: { '08': null } }, { slots: { '08': { clips: { idle: {} } } } }]) {
      const a = animatorOn(bad, []);
      await a.load();
      expect(a.canAnimate(7), JSON.stringify(bad)).toBe(false);
    }
  });

  it('the young stages keep their keys: 13, 23 and 33 are still the stages of dragon 03', () => {
    expect(Object.keys(ownAnim(anim).slots).filter((k) => Number(k) > 10)).toEqual(['13', '23', '33']);
    expect([12, 22, 32].map((s) => slotLabel(s).slice(0, 11))).toEqual(['13 Theodore', '23 Theodore', '33 Theodore']);
  });
});

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as old from '../../../test/legacy/js/dragons.js';
import { slotKey, type AnimData } from './animMath';
import { DRAGONS, REGION_SLOTS, availableClips, dragonFiles, dragonInfo, dragonSlot, dragonSrc } from './dragons';

const read = (p: string): string => readFileSync(resolve(process.cwd(), p), 'utf8');
const manifest = JSON.parse(read('app/static/art/manifest.json')) as {
  dragons: { slot: number; region: string; dragon_color_family: string; file: string; background: string }[];
};
const anim = JSON.parse(read('app/static/art/anim/anim.json')) as AnimData;
const css = read('app/src/brand/tokens.css');

describe('region-slot dragons', () => {
  it('has exactly nine dragons, one per palette slot, in manifest order, each with its art slot', () => {
    expect(REGION_SLOTS).toBe(9);
    expect(DRAGONS).toHaveLength(9);
    expect(manifest.dragons).toHaveLength(9);
    expect(DRAGONS.map((d) => d.slot)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    DRAGONS.forEach((d, i) => {
      const m = manifest.dragons[i];
      expect(m?.slot).toBe(i + 1);
      expect(d.slot).toBe(i + 1);
      expect(d.file, d.file).toBe(`dragon-${String(d.slot).padStart(2, '0')}-${d.region}-${d.accent}.webp`); // dragon-NN-<region>-<accent>
      expect(m?.region).toBe(d.region);
      expect(m?.dragon_color_family).toBe(d.accent);
      expect(m?.file).toBe('dragons/' + d.file);
      expect(m?.background.toLowerCase()).toBe(d.color);
    });
  });

  it('region colors equal the --region-N tokens', () => {
    DRAGONS.forEach((d, i) => expect(css).toContain(`--region-${i}: ${d.color};`));
  });

  it('matches the old table (region, family, file), but for the eighth: the old tenth dragon stands there, renumbered 08', () => {
    // The first client (test/legacy, a frozen copy) had ten. Areas keep their color names; every dragon but the eighth keeps its file.
    DRAGONS.forEach((d, i) => {
      expect(d.region).toBe(old.DRAGONS[i]?.region);
      expect(d.slot).toBe(i + 1);
      if (i !== 7) expect([d.accent, d.file]).toEqual([old.DRAGONS[i]?.family, old.DRAGONS[i]?.file]);
    });
    expect(old.DRAGONS).toHaveLength(10);
    // The serpent (old 08, dragon-08-mint-pink) is cut; the gold pocket dragon (old 10, dragon-10-periwinkle-gold) is 08 now.
    expect([old.DRAGONS[7]?.file, old.DRAGONS[9]?.family, old.DRAGONS[9]?.file]).toEqual(['dragon-08-mint-pink.webp', 'gold', 'dragon-10-periwinkle-gold.webp']);
    expect([DRAGONS[7]?.region, DRAGONS[7]?.accent, DRAGONS[7]?.file, DRAGONS[7]?.trait]).toEqual(['mint', 'gold', 'dragon-08-mint-gold.webp', 'The one who celebrates.']);
    for (const d of DRAGONS) expect(d.file).not.toMatch(/dragon-10|periwinkle-gold|mint-pink/);
  });

  it('every dragon has a one-line trait', () => {
    for (const d of DRAGONS) expect([d.trait.match(/^The [a-z -]+\.$/) !== null, d.flaw !== '', d.learning !== '']).toEqual([true, true, true]);
  });
});

describe('which dragon a colored area shows', () => {
  it('chooses the dragon by colored area, never by row or column, and wraps', () => {
    expect(dragonSlot(0)).toBe(0);
    expect(dragonSlot(8)).toBe(8);
    expect(dragonSlot(9)).toBe(0); // wraps at nine
    expect(dragonSlot(10)).toBe(1);
    expect(dragonSlot(-1)).toBe(8);
    expect(dragonSlot(NaN)).toBe(0);
    expect(dragonSrc(3)).toBe('art/dragons/dragon-04-aqua-red-orange.webp');
    expect(dragonSrc(7)).toBe('art/dragons/dragon-08-mint-gold.webp'); // the mint area shows the pocket dragon
    expect(dragonSrc(8)).toBe('art/dragons/dragon-09-apricot-lime.webp');
    expect(dragonInfo(12).slot).toBe(4);
  });

  it('a smaller board uses the first n slots (a 5x5 board = regions 0..4)', () => expect([...new Set([0, 1, 2, 3, 4].map(dragonSlot))]).toEqual([0, 1, 2, 3, 4]));

  it('every dragon still exists and is listed in SHA256SUMS', () => {
    const sums = new Set(read('app/static/art/SHA256SUMS').split('\n').filter(Boolean).map((l) => l.trim().split(/\s+/)[1]));
    for (const f of dragonFiles()) {
      expect(existsSync(resolve(process.cwd(), 'app', 'static', f)), f).toBe(true);
      expect(sums.has(f.replace('art/', '')), f).toBe(true);
    }
  });

  it('reads the available clips from the animation data (all nine dragons have the core clips)', () => {
    expect(availableClips(anim, 2)).toContain('cheer');
    // every dragon has the board clips and the win set, and the library moves; 05 has no bow yet (green keeps the shared kick effect)
    const core = ['blink', 'cheer', 'fly-in', 'idle', 'placed', 'sit-down', 'sleep', 'stink-puff', 'stink-puff-cloud'];
    const moves = ['bow', 'dance', 'sad', 'surprised', 'wave'];
    expect([...availableClips(anim, 0)].sort()).toEqual([...core, ...moves].sort()); // art slot 01
    expect([...availableClips(anim, 1)].sort()).toEqual([...core, ...moves].sort()); // 02
    expect([...availableClips(anim, 4)].sort()).toEqual([...core, 'dance', 'sad', 'surprised', 'wave'].sort()); // 05 has no bow yet
    expect([...availableClips(anim, 7)].sort()).toEqual([...core, ...moves].sort()); // art slot 08, the pocket dragon
    expect(availableClips(anim, 9)).toEqual(availableClips(anim, 0)); // wraps
    expect(slotKey(2)).toBe('03');
  });

});

describe('board clips in the animation data', () => {
  it('has the board blink where it is delivered and each clip\'s own frame count', () => {
    // All nine dragons have the board set: a 4-frame blink, and placed, the puff and its own cloud with 10 frames each
    // (01, 02, 04 and 05 have their new paws-down placed and puff, 05's is 14 and 09's is 16; every cloud is still 10). No dragon is left on the old 8-frame clips
    // and the shared cloud; the data still says each clip's count.
    for (let s = 0; s < REGION_SLOTS; s++) {
      expect(availableClips(anim, s), String(s)).toContain('blink');
      expect(anim?.slots[slotKey(s)]?.clips.blink?.frames, `${s} blink`).toBe(4);
      // The paws-down sets: placed 13 and the puff 13 (dragon 05: 14) on 01, 02, 04 and 05; every cloud is still 10.
      const paws = [0, 1, 3, 4].includes(s);
      const want = { placed: paws ? 13 : 10, 'stink-puff': ({ 0: 13, 1: 13, 3: 13, 4: 14, 8: 16 } as Record<number, number>)[s] ?? 10, 'stink-puff-cloud': 10 };
      for (const [clip, n] of Object.entries(want)) expect(anim?.slots[slotKey(s)]?.clips[clip]?.frames, `${s} ${clip}`).toBe(n);
    }
    // Every dragon's cloud is its own drawing: no two dragons ship the same cloud sheet
    const clouds = Array.from({ length: REGION_SLOTS }, (_, s) => read(`app/static/art/anim/${anim?.slots[slotKey(s)]?.clips['stink-puff-cloud']?.img ?? ''}`).length);
    expect(new Set(clouds).size).toBe(9);
    expect(availableClips(null, 0)).toEqual([]);
    expect(slotKey(2)).toBe('03');
  });
});

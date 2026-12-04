import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHEERS, DANCES, FLY_INS } from './animClipsKit';
import { landFrame, type AnimData } from './animMath';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;

describe('the cheers, fly-ins and dances of the dragons', () => {
  it('the cheers are 13 frames (dragon 05 and the batch 8 ones: 12) at 14 a second, two passes in one loop, in the 256 cell', () => {
    for (const [k, frames] of Object.entries(CHEERS)) {
      const c = anim.slots[k]?.clips.cheer;
      expect([c?.frames, c?.cell, c?.loop, c?.anchor, c?.seq.length, c?.ms], k).toEqual([frames, 256, true, [128, 248], frames * 2, frames * 2 * 71]);
      expect(new Set(c?.seq.map((s) => s[1])), k).toEqual(new Set([71]));
      expect(c?.seq.map((s) => s[0]), k).toEqual([...Array(frames).keys(), ...Array(frames).keys()]); // the second pass starts over at frame 1
    }
    // The win ceremony takes its length from each dragon's own clip.
  });
  it('the new fly-ins (batch 8) are 256-cell sheets played once: 83 ms (70 on two frames of 02) before the impact frame, 100 ms after it, 150 on the last, with a flight and a land tag', () => {
    for (const [k, [frames, impact]] of Object.entries(FLY_INS)) {
      const c = anim.slots[k]?.clips['fly-in'];
      expect([c?.frames, c?.cell, c?.loop, c?.anchor, c?.impactPoint, c?.impactFrame, c?.seq.length], k).toEqual([frames, 256, false, [128, 248], [128, 249], impact, frames]);
      expect(c?.seq.map((s) => s[0]), k).toEqual([...Array(frames).keys()]); // every frame is shown, once
      const holds = c?.seq.map((s) => s[1]) ?? [];
      expect(holds.slice(0, impact).every((ms) => ms === 83 || ms === 70), k).toBe(true); // the flight
      expect([83, 100], k).toContain(holds[impact]); // the impact frame itself
      expect(holds.slice(impact + 1, -1).every((ms) => ms === 100), k).toBe(true); // the landing
      expect(c?.seq.at(-1)?.[1], k).toBe(150);
      expect(c?.ms, k).toBe(c?.seq.reduce((sum, s) => sum + s[1], 0));
      expect(c?.tags?.map((t) => [t.name, t.from, t.to]), k).toEqual([['flight', 0, impact - 1], ['land', impact, frames - 1]]);
      expect(landFrame(c as NonNullable<typeof c>), k).toBe(impact); // read from the clip, never the old 12
    }
  });
  it('the dances (batches 6 and 8) are 12 frames (dragon 01: 11) at 12 a second, looped, with a 483 ms rest hold on frame 1', () => {
    for (const [k, frames] of Object.entries(DANCES)) {
      const c = anim.slots[k]?.clips.dance;
      expect([c?.frames, c?.cell, c?.loop, c?.anchor, c?.seq.length, c?.ms], k).toEqual([frames, 192, true, [96, 186], frames, 483 + (frames - 1) * 83]);
      expect(c?.seq.map((s) => s[1]), k).toEqual([483, ...Array(frames - 1).fill(83)]);
      expect(c?.seq.map((s) => s[0]), k).toEqual([...Array(frames).keys()]); // every frame is shown, once
    }
  });
});

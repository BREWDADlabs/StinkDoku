import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as old from '../../../test/legacy/js/anim.js';
import { WIN_SLOT, frameAt, frameCount, framePos, landFrame, pickWinSpots, restFrame, slotKey, slotsWith, stepOfFrame, winPlacement, winTimeline, type AnimData } from './animMath';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;
const loop = { seq: [[0, 500], [1, 180], [2, 420]] as [number, number][], loop: true, ms: 1100 };
const once = { seq: [[0, 70], [1, 100], [7, 200]] as [number, number][], loop: false, ms: 370 };

describe('frameAt', () => {
  it('plays holds in order and wraps a loop', () => {
    expect(frameAt(loop, 0)).toBe(0);
    expect(frameAt(loop, 499)).toBe(0);
    expect(frameAt(loop, 500)).toBe(1);
    expect(frameAt(loop, 700)).toBe(2);
    expect(frameAt(loop, 1100)).toBe(0);
    expect(frameAt(loop, 1100 + 520)).toBe(1);
    expect(frameAt(loop, -20)).toBe(2);
  });
  it('ends a one-shot with null', () => {
    expect(frameAt(once, 0)).toBe(0);
    expect(frameAt(once, 169)).toBe(1);
    expect(frameAt(once, 170)).toBe(7);
    expect(frameAt(once, 370)).toBeNull();
    expect(frameAt(once, -5)).toBe(0);
  });
  it('handles an empty clip', () => {
    expect(frameAt({ seq: [] }, 5)).toBeNull();
  });
  it('agrees with the old code over many times', () => {
    for (const c of [loop, once]) for (let t = -50; t < 2500; t += 7) expect(frameAt(c, t)).toBe(old.frameAt(c, t));
  });
});

describe('stepOfFrame, framePos and slot keys', () => {
  it('finds the time a frame first shows', () => {
    expect(stepOfFrame(once, 7)).toBe(170);
    expect(stepOfFrame(once, 9)).toBe(-1);
  });
  it('maps frames to sheet percentages', () => {
    const c = { cols: 4, rows: 2 };
    expect(framePos(c, 0)).toEqual({ size: '400% 200%', pos: '0% 0%' });
    expect(framePos(c, 3).pos).toBe('100% 0%');
    expect(framePos(c, 5).pos).toBe('33.33333333333333% 100%');
    expect(framePos({ cols: 4, rows: 1 }, 2).pos).toBe('66.66666666666666% 0%');
  });
  it('slot keys are 1-based and padded', () => {
    expect(slotKey(0)).toBe('01');
    expect(slotKey(8)).toBe('09');
    expect(slotKey(7)).toBe('08'); // the art slot: the palette slot + 1 (artSlots.test.ts)
  });
});

describe('shipped animation sheets', () => {
  const slots = Object.entries(anim.slots);
const adults = slots.filter(([k]) => Number(k) <= 10); // slots 11 and up are the young stages (stages.test.ts)
  it('has all nine dragons, 01 to 09, with the five core clips and the win set', () => {
    expect(adults.map(([k]) => k).sort()).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
    expect(adults.map(([k]) => k).sort()).toEqual(Array.from({ length: 9 }, (_, s) => slotKey(s)).sort());
    for (const [, s] of adults) for (const c of ['idle', 'placed', 'sleep', 'stink-puff', 'stink-puff-cloud']) expect(s.clips[c], c).toBeTruthy();
    expect(anim.slots['03']?.clips['kick-impact-fx']?.frames).toBe(8);
    for (const [k, s] of adults) {
      // The win set: cheer (13 for 01, 02, 04 and 07, else 12), sit-down 8 (12 for 01, 02, 04 and 05) and the fly-in (17 frames with the impact on
      // frame 12 unless it is one of the four new ones, FLY_INS); the fly-in's first landing frame is the impact
      const cheer = CHEERS[k];
      const sitDown = ['01', '02', '04', '05'].includes(k) ? 12 : 8;
      const [flyFrames, impact] = FLY_INS[k] ?? [17, 12];
      expect([s.clips.cheer?.frames, s.clips['sit-down']?.frames, s.clips['fly-in']?.frames], k).toEqual([cheer, sitDown, flyFrames]);
      expect(s.clips['fly-in']?.impactFrame, k).toBe(impact);
      expect(s.clips['fly-in']?.tags?.find((t) => t.name === 'land')?.from, k).toBe(impact);
    }
  });
  it('every sheet file exists and every sequence frame is on the sheet', () => {
    for (const [, s] of slots) {
      for (const [name, c] of Object.entries(s.clips)) {
        expect(existsSync(resolve(process.cwd(), 'app/static/art/anim', c.img)), c.img).toBe(true);
        for (const [f] of c.seq) expect(f, name).toBeLessThan(c.cols * c.rows);
      }
    }
  });
  it('dragons with the same number of frames in a clip share its timing (a dragon may have its own count: placed 10 or 8)', () => {
    // The clouds of 01, 02, 04 and 05 are the exception: they keep their 10 frames but play at 12 a second with the new puffs.
    for (const c of ['idle', 'placed', 'sleep', 'stink-puff', 'stink-puff-cloud']) {
      const byCount = new Map<number, (typeof adults)[number][1]['clips'][string][]>();
      for (const [k, s] of adults) {
        if (['01', '02', '04', '05'].includes(k) && c === 'stink-puff-cloud') continue;
        const clip = s.clips[c];
        if (clip) byCount.set(frameCount(clip), [...(byCount.get(frameCount(clip)) ?? []), clip]);
      }
      for (const group of byCount.values()) for (const clip of group) expect(clip.seq, c).toEqual(group[0]?.seq);
    }
  });
  it('every clip carries its own frame count, and its sequence stays inside it', () => {
    for (const [, s] of slots) {
      for (const [name, c] of Object.entries(s.clips)) {
        expect(Number.isInteger(c.frames) && (c.frames as number) > 0, name).toBe(true);
        expect(c.frames as number, name).toBeLessThanOrEqual(c.cols * c.rows);
        for (const [f] of c.seq) expect(f, name).toBeLessThan(c.frames as number);
      }
    }
  });
});

describe('the approved board clips (each with its own frame count and speed)', () => {
  // Dragon 01: placed, cheer, sit-down and stink-puff (PR 3; placed, sit-down and stink-puff now the paws-down sets).
  // Dragons 02, 04 and 05: the paws-down placed, sit-down and stink-puff. Each cloud keeps its art and plays at 12 fps.
  const want: Record<string, Record<string, [number, number]>> = {
    '01': { placed: [13, 62], cheer: [13, 71], 'sit-down': [12, 83], 'stink-puff': [13, 83] },
    '02': { placed: [13, 62], 'sit-down': [12, 83], 'stink-puff': [13, 83] },
    '04': { placed: [13, 62], 'sit-down': [12, 83], 'stink-puff': [13, 83] },
    '05': { placed: [13, 62], 'sit-down': [12, 83], 'stink-puff': [14, 83] },
  };
  it('placed 13 frames at 16 a second, cheer 13 at 14, sit-down 12 at 12, stink-puff 13 at 12 (dragon 05: 14)', () => {
    for (const [slot, clips] of Object.entries(want)) {
      for (const [name, [frames, ms]] of Object.entries(clips)) {
        const c = anim.slots[slot]?.clips[name];
        expect(c?.frames, `${slot} ${name}`).toBe(frames);
        expect(new Set(c?.seq.map((s) => s[1])), `${slot} ${name}`).toEqual(new Set([ms]));
        expect(new Set(c?.seq.map((s) => s[0])).size, `${slot} ${name}`).toBe(frames); // every frame is shown
        expect(1000 / ms, `${slot} ${name}`).toBeGreaterThanOrEqual(12);
      }
      const cloud = anim.slots[slot]?.clips['stink-puff-cloud'];
      expect([cloud?.frames, cloud?.startMs, new Set(cloud?.seq.map((s) => s[1]))], `${slot} cloud`).toEqual([10, 0, new Set([83])]);
    }
  });
  it('every other dragon and every other clip is exactly as before', async () => {
    const { createHash } = await import('node:crypto');
    const rest = structuredClone(anim);
    for (const k of ['01', '02', '04', '05']) for (const n of ['placed', 'sit-down', 'stink-puff', 'stink-puff-cloud', 'idle', 'sleep']) delete rest.slots[k]?.clips[n];
    for (const [name, slots] of Object.entries(LIBRARY_MOVES)) for (const k of slots) delete rest.slots[k]?.clips[name];
    for (const k of Object.keys(CHEERS)) delete rest.slots[k]?.clips.cheer;
    for (const k of Object.keys(FLY_INS)) delete rest.slots[k]?.clips['fly-in'];
    delete rest.slots['09']?.clips['stink-puff'];
    for (const k of Object.keys(DANCES)) delete rest.slots[k]?.clips.dance;
    // Blink and the other dragons' fly-ins keep their clip data (their sheets are new art: artFiles.test.ts), so they stay inside this fingerprint.
    expect(createHash('sha256').update(JSON.stringify(rest)).digest('hex')).toBe('07c0cf874c2ce3128ee2fce1e1de5acb53390ac61b26cbc76bfda291d8601863');
  });
});

// The library moves (batches 1 to 8; the dances are batch 6): every dragon has each one. Frame counts are 12 except where noted.
const ALL_NINE = ['01', '02', '03', '04', '05', '06', '07', '08', '09'];
const LIBRARY_MOVES: Record<string, string[]> = { wave: ALL_NINE, sad: ALL_NINE, surprised: ALL_NINE, bow: ALL_NINE };
const OTHER_FRAMES: Record<string, number> = { '06 bow': 14, '07 bow': 14, '07 wave': 13, '03 sad': 14 };
const DANCES: Record<string, number> = { '01': 11, '02': 12, '03': 12, '04': 12, '05': 12, '06': 12, '07': 12, '08': 12, '09': 12 };
// The cheers, all in the 256 cell at 14 a second, two passes in one loop: the paws-down set has 13 frames (dragon 05: 12), the others 12 (batch 8).
const CHEERS: Record<string, number> = { '01': 13, '02': 13, '03': 12, '04': 13, '05': 12, '06': 12, '07': 13, '08': 12, '09': 12 };
// The fly-ins that are not the old 17 frames with the impact on frame 12: [frames, impact frame] (batch 8).
const FLY_INS: Record<string, [number, number]> = { '02': [22, 13], '05': [25, 15], '07': [20, 14], '09': [24, 19] };

describe('the library moves, each with its own frame count and speed', () => {
  it('wave, sad, surprised and bow are 12 frames at 12 a second, played once (dragon 07 waves in 13; 06 and 07 bow in 14; dragon 03 sad is 14)', () => {
    for (const [name, slots] of Object.entries(LIBRARY_MOVES)) {
      for (const k of slots) {
        const c = anim.slots[k]?.clips[name];
        const frames = OTHER_FRAMES[`${k} ${name}`] ?? 12;
        expect([c?.frames, c?.cell, c?.loop, c?.anchor, new Set(c?.seq.map((s) => s[1])), c?.seq.length], `${k} ${name}`).toEqual([frames, 192, false, [96, 186], new Set([83]), frames]);
        expect(new Set(c?.seq.map((s) => s[0])).size, `${k} ${name}`).toBe(frames); // every frame is shown, once
        expect(c?.ms, `${k} ${name}`).toBe(frames * 83);
      }
    }
  });
  it('the dragons that have each move are the ones the game picks from (Performer, the wrong-move bubble)', () => {
    const have = (name: string) => slotsWith(anim, name).map((s) => slotKey(s));
    const all = ['01', '02', '03', '04', '05', '06', '07', '08', '09'];
    expect(have('wave')).toEqual(all);
    expect(have('sad')).toEqual(all);
    expect(have('surprised')).toEqual(all);
    expect(have('bow')).toEqual(all); // every dragon bows now
    expect(have('dance')).toEqual(all); // played in the won head-to-head (H2hPlay)
  });
  it('the cheers are 13 frames (dragon 05 and the batch 8 ones: 12) at 14 a second, two passes in one loop, in the 256 cell', () => {
    for (const [k, frames] of Object.entries(CHEERS)) {
      const c = anim.slots[k]?.clips.cheer;
      expect([c?.frames, c?.cell, c?.loop, c?.anchor, c?.seq.length, c?.ms], k).toEqual([frames, 256, true, [128, 248], frames * 2, frames * 2 * 71]);
      expect(new Set(c?.seq.map((s) => s[1])), k).toEqual(new Set([71]));
      expect(c?.seq.map((s) => s[0]), k).toEqual([...Array(frames).keys(), ...Array(frames).keys()]); // the second pass starts over at frame 1
    }
    // The win ceremony takes its length from each dragon's own clip.
  });
  it('the new fly-ins (batch 8) are 256-cell sheets played once: 83 ms (70 on two frames of 02) to the impact frame, 100 ms landing, 150 on the last, with a flight and a land tag', () => {
    for (const [k, [frames, impact]] of Object.entries(FLY_INS)) {
      const c = anim.slots[k]?.clips['fly-in'];
      expect([c?.frames, c?.cell, c?.loop, c?.anchor, c?.impactPoint, c?.impactFrame, c?.seq.length], k).toEqual([frames, 256, false, [128, 248], [128, 249], impact, frames]);
      expect(c?.seq.map((s) => s[0]), k).toEqual([...Array(frames).keys()]); // every frame is shown, once
      expect(c?.seq.map((s) => s[1]).slice(impact + 1, -1).every((ms) => ms === 100), k).toBe(true);
      expect(c?.seq.map((s) => s[1]).slice(0, impact + 1).every((ms) => ms === 83 || ms === 70), k).toBe(true);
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
  it("dragon 09's puff is 16 frames at 12 a second, and its cloud is unchanged", () => {
    const puff = anim.slots['09']?.clips['stink-puff'];
    const cloud = anim.slots['09']?.clips['stink-puff-cloud'];
    expect([puff?.frames, puff?.ms, puff?.cell], 'puff').toEqual([16, 16 * 83, 192]);
    expect([cloud?.frames, cloud?.startMs, cloud?.ms], 'cloud').toEqual([10, undefined, 930]);
  });
  it("dragon 05's puff is 14 frames at 12 a second, and its cloud, unchanged, still starts with the puff", () => {
    const puff = anim.slots['05']?.clips['stink-puff'];
    const cloud = anim.slots['05']?.clips['stink-puff-cloud'];
    expect([puff?.frames, puff?.ms], 'puff').toEqual([14, 14 * 83]);
    expect([cloud?.frames, cloud?.startMs, cloud?.ms], 'cloud').toEqual([10, 0, 10 * 83]);
  });
});

describe('the paws-down idle and sleep: the one frame a resting dragon shows', () => {
  // At rest a dragon is one frame that CSS breathes (animMath.restFrame), so dragons 01, 02, 04 and 05 ship the first frame
  // of their approved 32-frame idle and sleep sets; the 32 frames are kept in the art repository, not shipped.
  it('dragons 01, 02, 04 and 05 have a one-frame idle and sleep, the others keep their four', () => {
    for (const [k, s] of Object.entries(anim.slots).filter(([k]) => Number(k) <= 10)) {
      const paws = ['01', '02', '04', '05'].includes(k);
      for (const name of ['idle', 'sleep']) {
        const c = s.clips[name];
        expect([c?.frames, c?.cell], `${k} ${name}`).toEqual([paws ? 1 : 4, 192]);
        if (paws) expect([c?.cols, c?.rows, c?.seq, c?.loop, c?.anchor], `${k} ${name}`).toEqual([1, 1, [[0, 83]], true, [96, 186]]);
        expect(restFrame(name, c as NonNullable<typeof c>), `${k} ${name}`).toBe(0);
      }
      expect([s.clips.blink?.frames, s.clips['fly-in']?.frames], k).toEqual([4, FLY_INS[k]?.[0] ?? 17]);
    }
  });
});

describe('win sequence', () => {
  const g = anim.slots['03']?.clips as Record<string, NonNullable<AnimData['slots'][string]>['clips'][string]>;
  const fly = g['fly-in'] as NonNullable<typeof g[string]>;
  const cheer = g.cheer as NonNullable<typeof g[string]>;
  it('green is the win dragon and the impact is the first landing frame, read from the data', () => {
    expect(WIN_SLOT).toBe(2);
    const tl = winTimeline(cheer, fly);
    expect(tl.flyStart).toBe(cheer.ms);
    // the travel across the board ends on the first landing frame (the `land` tag), which is also the impact
    expect(landFrame(fly)).toBe(12);
    expect(tl.land).toBe(stepOfFrame(fly, 12));
    expect(tl.land).toBeGreaterThan(800);
    expect(tl.impact - tl.flyStart).toBe(tl.land);
    expect(tl.flyEnd).toBeGreaterThan(tl.impact);
    expect(tl.travel).toBe(tl.land);
  });
  it('takes the landing from the tag, else the impact frame, and travels the whole clip without either', () => {
    const seq: [number, number][] = Array.from({ length: 17 }, (_, i) => [i, 100]);
    const base = { seq, ms: 1700 };
    expect(winTimeline({ ms: 0 }, { ...base, impactFrame: 9, tags: [{ name: 'land', from: 7, to: 16 }] }).land).toBe(700);
    expect(winTimeline({ ms: 0 }, { ...base, impactFrame: 9 }).land).toBe(900);
    expect(winTimeline({ ms: 0 }, base)).toMatchObject({ land: -1, travel: 1700 });
    // the old 17-frame data (glide, land from frame 10, kick on 15) still times as before
    const legacy = { ...base, impactFrame: 15, tags: [{ name: 'land', from: 10, to: 13 }] };
    expect(winTimeline({ ms: 500 }, legacy)).toEqual(old.winTimeline({ ms: 500 }, legacy));
  });
  it("puts the impact point (the feet) on the target tile's right edge, mid-height", () => {
    const point = fly.impactPoint as [number, number];
    const p = winPlacement(200, point, fly.cell, { right: 300, top: 100, height: 60 });
    expect(p).toEqual(old.winPlacement(200, point, fly.cell, { right: 300, top: 100, height: 60 }));
    expect(p.impactX).toBe(300);
    expect(p.impactY).toBe(130);
    expect(p.left + (point[0] / fly.cell) * 200).toBeCloseTo(300);
    expect(p.top + (point[1] / fly.cell) * 200).toBeCloseTo(130);
  });
});

describe('pickWinSpots: the win dragon keeps off the board dragons', () => {
  const seq = (vals: number[]) => {
    let i = 0;
    return () => vals[i++ % vals.length] as number;
  };
  const cells = (n: number, sol: number[]): number[] => sol.map((c, r) => r * n + c);
  const covered = (n: number, target: number): number[] => {
    const r = Math.floor(target / n);
    const c = target % n;
    return [[r, c + 1], [r - 1, c + 1], [r, c + 2], [r - 1, c + 2]]
      .filter(([a, b]) => (a as number) >= 0 && (b as number) < n)
      .map(([a, b]) => (a as number) * n + (b as number));
  };
  it('never kicks a dragon tile and lands on empty squares when the board allows it', () => {
    const boards: [number, number[]][] = [[5, [4, 2, 0, 3, 1]], [6, [1, 3, 5, 0, 2, 4]], [9, [0, 2, 4, 6, 8, 1, 3, 5, 7]]];
    for (const [n, sol] of boards) {
      const d = cells(n, sol);
      for (const rnd of [0, 0.3, 0.6, 0.999]) {
        const { target, cheerRow } = pickWinSpots(n, d, () => rnd);
        expect(d).not.toContain(target);
        expect(target % n).toBeLessThanOrEqual(n - 3);
        expect(Math.floor(target / n)).toBeGreaterThanOrEqual(1);
        expect(covered(n, target).filter((k) => d.includes(k))).toEqual([]);
        expect(cheerRow).toBeGreaterThanOrEqual(1);
        expect(cheerRow).toBeLessThan(n);
        expect(pickWinSpots(n, d, () => rnd)).toEqual(old.pickWinSpots(n, d, () => rnd));
      }
    }
  });
  it('cheers on the lowest pair of rows with no dragon in the first column', () => {
    expect(pickWinSpots(5, [4 * 5 + 0, 1 * 5 + 1, 0 * 5 + 3, 2 * 5 + 4, 3 * 5 + 2], seq([0])).cheerRow).toBe(3);
    expect(pickWinSpots(6, [], seq([0])).cheerRow).toBe(5);
  });
  it('still returns a spot on a tiny or full board', () => {
    const all = Array.from({ length: 9 }, (_, k) => k);
    const s = pickWinSpots(3, all, seq([0.5]));
    expect(s.target).toBeGreaterThanOrEqual(0);
    expect(s.target).toBeLessThan(9);
  });
});

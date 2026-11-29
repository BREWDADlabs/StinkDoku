import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAnimator } from './anim';
import { WIN_SLOT, pickWinSlot, winSlotsOf, type AnimData, type Clip } from './animMath';
import { ceremonyHome } from '../game/win/Ceremony';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;
const clip = (img: string): Clip => ({ img, cols: 1, rows: 1, cell: 256, seq: [[0, 100]], loop: false, ms: 100, anchor: [128, 248] });
const ALL = [0, 1, 2, 3, 4, 5, 6, 7, 8]; // the nine dragons (palette slots); every one ships the win set
/** The shipped data without the win clips of dragon 05 (slot 4), then with stand-ins for them (no kick effect of its own). */
function withoutDancer(): AnimData {
  const data = JSON.parse(JSON.stringify(anim)) as AnimData;
  const s5 = data.slots['05'];
  if (!s5) throw new Error('slot 05 missing');
  for (const c of ['cheer', 'sit-down', 'fly-in']) delete s5.clips[c];
  return data;
}
function withSecondDancer(): AnimData {
  const data = withoutDancer();
  for (const c of ['cheer', 'sit-down', 'fly-in']) (data.slots['05'] as AnimData['slots'][string]).clips[c] = clip(`dragon-05-rose-cyan_${c}.webp`);
  return data;
}

describe('which dragons can do the win ceremony', () => {
  it('all nine dragons have the clips today; with no data green performs', () => {
    expect(winSlotsOf(anim)).toEqual(ALL);
    expect(winSlotsOf(anim)).toContain(pickWinSlot(winSlotsOf(anim), 25));
    expect(pickWinSlot(winSlotsOf(anim), 25)).toBe(pickWinSlot(winSlotsOf(anim), 25));
    expect(winSlotsOf(null)).toEqual([WIN_SLOT]);
  });

  it('a dragon counts once it has cheer, sit-down and fly-in (the kick effect is shared)', () => {
    expect(winSlotsOf(withoutDancer())).toEqual(ALL.filter((s) => s !== 4));
    expect(winSlotsOf(withSecondDancer())).toEqual(ALL);
    const half = withSecondDancer();
    delete half.slots['05']?.clips['fly-in'];
    expect(winSlotsOf(half)).toEqual(ALL.filter((s) => s !== 4));
  });

  it('the same level always gets the same performer, and levels take turns', () => {
    const slots = [2, 3, 5];
    expect(pickWinSlot(slots, 25)).toBe(pickWinSlot(slots, 25));
    expect(new Set([0, 1, 2].map((l) => pickWinSlot(slots, l)))).toEqual(new Set(slots));
    expect(pickWinSlot(slots, null)).toBe(2);
  });

  it('prefers a dragon that is on the board, and falls back to any when none is', () => {
    expect(pickWinSlot([2, 3, 5], 7, [5])).toBe(5);
    expect(pickWinSlot([2, 3, 5], 7, [0, 1])).toBe([2, 3, 5][7 % 3]);
  });
});

describe('the ceremony dragon on the board', () => {
  it('hides the square of the performer\'s own color, whichever dragon it is', () => {
    const regions = [0, 1, 2, 3, 3, 2];
    expect(ceremonyHome([0, 2, 4], regions, 3)).toBe(4);
    expect(ceremonyHome([0, 2, 4], regions)).toBe(2);
    expect(ceremonyHome([0, 4], regions, 2)).toBe(-1);
  });
});

describe('the animator and win clips of other dragons', () => {
  const make = (data: AnimData) => createAnimator({ fetchImpl: async () => ({ ok: true, json: async () => data }), decode: async () => true, requestFrame: () => 0, cancelFrame: () => undefined });

  it('lists the performers, loads one on request and uses green\'s kick effect for a dragon without its own', async () => {
    const a = make(withSecondDancer());
    await a.load();
    expect(a.winSlots()).toEqual(ALL);
    expect(a.canWin(4)).toBe(false);
    expect(await a.wantWin(4)).toBe(true);
    expect(a.canWin(4)).toBe(true); // its own clips and green's shared kick effect are loaded together
    expect(a.has(WIN_SLOT, 'kick-impact-fx')).toBe(true);
    expect(a.has(WIN_SLOT, 'cheer')).toBe(false); // green's own clips were not asked for
    expect(a.winClip(4, 'cheer')?.img).toBe('dragon-05-rose-cyan_cheer.webp');
    expect(a.winClip(4, 'kick-impact-fx')?.img).toBe(anim.slots['03']?.clips['kick-impact-fx']?.img);
  });

  it('uses the shipped data: every dragon can perform once its clips and green\'s kick effect are loaded', async () => {
    const a = make(anim);
    await a.load();
    expect(a.winSlots()).toEqual(ALL);
    expect(a.canWin()).toBe(false);
    await a.wantWin(WIN_SLOT);
    expect(a.canWin()).toBe(true);
    expect(a.canWin(5)).toBe(false); // not loaded yet
    expect(await a.wantWin(5)).toBe(true);
    expect(a.canWin(5)).toBe(true);
    expect(a.winClip(5, 'kick-impact-fx')?.img).toBe(anim.slots['03']?.clips['kick-impact-fx']?.img);
  });
});

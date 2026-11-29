import { describe, expect, it } from 'vitest';
import type { AnimData, Clip } from '../../brand/animMath';
import { START, advance, clipNames, factsOf, frameOf, ghostFrame, layerStyle, nextClip, nextDragon, progress, seqMs, slotLabel, slotList, stepBy, stillBox, stillFrame, tileFrame } from './reviewMath';

const clip = (seq: [number, number][], more: Partial<Clip> = {}): Clip => ({ img: 'a.webp', cols: 4, rows: 1, cell: 192, seq, loop: false, ms: seq.reduce((a, s) => a + s[1], 0), anchor: [96, 186], ...more });
const idle = clip([[0, 500], [1, 180], [2, 420], [1, 180]], { loop: true });
const data: Pick<AnimData, 'slots'> = {
  slots: {
    '03': { body: 'green', clips: { idle, wave: clip([[0, 100], [1, 100], [2, 100]]) } },
    '01': { body: 'blue', clips: { idle, placed: clip([[0, 80], [5, 80]], { cols: 6, rows: 2 }) } },
    '13': { body: 'green', clips: { hatch: clip([[0, 100]]) } },
  },
};

describe('the frame stepper', () => {
  it('moves through the holds exactly and wraps when looping', () => {
    expect(seqMs(idle)).toBe(1280);
    expect(advance(idle, START, 499, true)).toEqual({ step: 0, into: 499, done: false });
    expect(advance(idle, START, 500, true)).toEqual({ step: 1, into: 0, done: false });
    expect(advance(idle, { step: 1, into: 100, done: false }, 100, true)).toEqual({ step: 2, into: 20, done: false });
    expect(advance(idle, { step: 3, into: 170, done: false }, 20, true)).toEqual({ step: 0, into: 10, done: false });
  });
  it('keeps its place over whole laps, however long the gap', () => {
    const at = { step: 2, into: 40, done: false };
    expect(advance(idle, at, 1280 * 1000, true)).toEqual(at);
    expect(advance(idle, at, 1280 * 7 + 400, true)).toEqual({ step: 3, into: 20, done: false });
  });
  it('stops on the last step of a play-once run and stays there', () => {
    const wave = clip([[0, 100], [1, 100], [2, 100]]);
    const end = advance(wave, START, 5000, false);
    expect(end).toEqual({ step: 2, into: 0, done: true });
    expect(advance(wave, end, 100, false)).toBe(end);
    expect(advance(wave, { step: 2, into: 0, done: false }, 99, false).done).toBe(false);
  });
  it('ignores an empty clip, a zero-length clip and time that does not move forward', () => {
    expect(advance(clip([]), START, 50, true)).toBe(START);
    expect(advance(clip([[0, 0], [1, 0]]), START, 50, true)).toBe(START);
    expect(advance(idle, START, 0, true)).toBe(START);
    expect(advance(idle, START, -5, true)).toBe(START);
  });
  it('skips a step with no hold', () => {
    expect(advance(clip([[0, 100], [1, 0], [2, 100]]), START, 100, true)).toEqual({ step: 2, into: 0, done: false });
  });
  it('steps one frame at a time: round the ends when looping, stopping at them when not', () => {
    expect(stepBy(idle, { step: 1, into: 90, done: false }, 1, true)).toEqual({ step: 2, into: 0, done: false });
    expect(stepBy(idle, START, -1, true).step).toBe(3);
    expect(stepBy(idle, { step: 3, into: 0, done: false }, 1, true).step).toBe(0);
    expect(stepBy(idle, START, -1, false).step).toBe(0);
    expect(stepBy(idle, { step: 3, into: 0, done: true }, 1, false)).toEqual({ step: 3, into: 0, done: false });
    expect(stepBy(clip([]), START, 1, true)).toEqual(START);
  });
  it('names the sheet frame, the onion-skin frame and the still', () => {
    expect(frameOf(idle, { step: 2, into: 0, done: false })).toBe(2);
    expect(frameOf(idle, { step: 99, into: 0, done: false })).toBe(1); // a position left over from a longer clip
    expect(ghostFrame(idle, { step: 2, into: 0, done: false }, false)).toBe(1);
    expect(ghostFrame(idle, START, true)).toBe(1); // looping: the frame before the first is the last
    expect(ghostFrame(idle, START, false)).toBeNull();
    expect(stillFrame(clip([[3, 100], [0, 100]]))).toBe(3);
    expect(stillFrame(clip([]))).toBe(0);
  });
  it('plays a grid tile on repeat, a play-once clip resting on its last frame', () => {
    const wave = clip([[0, 100], [1, 100], [2, 100]]);
    expect([0, 150, 299, 300, 899, 900].map((t) => tileFrame(wave, t))).toEqual([0, 1, 2, 2, 2, 0]);
    expect([0, 500, 1279, 1280].map((t) => tileFrame(idle, t))).toEqual([0, 1, 1, 0]);
    expect(tileFrame(clip([]), 10)).toBe(0);
  });
});

describe('the facts', () => {
  it('counts frames, steps, speed and length', () => {
    expect(factsOf(idle)).toEqual({ steps: 4, frames: 3, cells: 4, fps: 4000 / 1280, ms: 1280, seqMs: 1280, loop: true, cell: 192 });
    expect(factsOf(clip([[0, 100]], { ms: 250 }))).toMatchObject({ ms: 250, seqMs: 100, fps: 4 });
    expect(factsOf(clip([])).fps).toBe(0);
  });
});

describe('going through everything', () => {
  it('lists dragons in number order with their names, and clips in data order', () => {
    expect(slotList(data)).toEqual([0, 2, 12]);
    expect(clipNames(data, 2)).toEqual(['idle', 'wave']);
    expect(clipNames(data, 7)).toEqual([]);
    expect([0, 2, 12, 22, 32].map(slotLabel)).toEqual(['01 Edwin', '03 Theodore', '13 Theodore (hatchling)', '23 Theodore (young)', '33 Theodore (teen)']);
  });
  it('visits every clip of every dragon, then starts again', () => {
    const seen: string[] = [];
    let at = { slot: 0, clip: 'idle' };
    for (let i = 0; i < 6; i++) {
      seen.push(`${at.slot}/${at.clip}`);
      at = nextClip(data, at);
    }
    expect(seen).toEqual(['0/idle', '0/placed', '2/idle', '2/wave', '12/hatch', '0/idle']);
    expect(nextClip(data, { slot: 0, clip: 'idle' }, -1)).toEqual({ slot: 12, clip: 'hatch' });
    expect(nextClip(data, { slot: 2, clip: 'idle' }, -1)).toEqual({ slot: 0, clip: 'placed' });
  });
  it('jumps to the next dragon and says how far through it is', () => {
    expect(nextDragon(data, 0)).toEqual({ slot: 2, clip: 'idle' });
    expect(nextDragon(data, 12)).toEqual({ slot: 0, clip: 'idle' });
    expect(nextDragon(data, 0, -1)).toEqual({ slot: 12, clip: 'hatch' });
    expect(nextDragon({ slots: {} }, 4)).toEqual({ slot: 4, clip: '' });
    expect(progress(data, { slot: 2, clip: 'wave' })).toEqual({ index: 4, total: 5 });
  });
});

describe('drawing from the sheet', () => {
  it('cuts one frame out of the sheet', () => {
    expect(layerStyle('art/anim/', clip([], { cols: 6, rows: 2, img: 'x.webp' }), 7)).toEqual({ backgroundImage: 'url("art/anim/x.webp")', backgroundSize: '600% 200%', backgroundPosition: '20% 100%' });
  });
  it('puts the still in the same box, or at its true size on the anchor under a bigger clip', () => {
    expect(stillBox(idle, idle)).toEqual({ left: '0%', top: '0%', width: '100%', height: '100%' });
    expect(stillBox({ cell: 256, anchor: [128, 250] }, { cell: 192, anchor: [96, 186] })).toEqual({ left: '12.5%', top: '25%', width: '75%', height: '75%' });
  });
});

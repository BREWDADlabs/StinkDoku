import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAnimator, idleOffset, type Animator } from './anim';
import { BLEND_MS, type AnimData } from './animMath';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;
const fakeFetch = async () => ({ ok: true, json: async () => anim });

/** An animator with fake frames, clock, visibility and motion so every step is controlled. */
function setup(extra: { clock?: { t: number } } = {}) {
  const frames: (() => void)[] = [];
  const state = { hidden: false, reduced: false };
  const clock = extra.clock ?? { t: 1000 };
  const a = createAnimator({
    fetchImpl: fakeFetch,
    decode: async () => true,
    now: () => clock.t,
    isHidden: () => state.hidden,
    reducedMotion: () => state.reduced,
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => undefined,
  });
  const run = (): void => frames.splice(0).forEach((cb) => cb());
  return { a, frames, state, clock, run };
}

async function loaded(): Promise<ReturnType<typeof setup>> {
  const t = setup();
  await t.a.load();
  return t;
}

describe('animator loading', () => {
  it('stays on the still art until the sheets are ready', async () => {
    const t = setup();
    expect(t.a.canAnimate(2)).toBe(false);
    expect(t.a.view(2, 'idle', null, 0)).toBeNull();
    await t.a.load();
    expect(t.a.canAnimate(2)).toBe(true);
    expect(t.a.view(2, 'idle', null, 0)?.clip).toBe('idle');
  });

  it('a sheet asked for while anim.json is still loading is decoded once it has arrived', async () => {
    const t = setup();
    const loading = t.a.load();
    const asked = t.a.want(2, 'placed');
    await loading;
    expect(await asked).toBe(true);
    expect(t.a.has(2, 'placed')).toBe(true);
    const bad = createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });
    void bad.load();
    expect(await bad.want(2, 'idle')).toBe(false);
  });

  it('survives a failed load', async () => {
    const bad = createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });
    expect(await bad.load()).toBe(false);
    const thrown = createAnimator({ fetchImpl: async () => Promise.reject(new Error('offline')) });
    expect(await thrown.load()).toBe(false);
  });

  it('gives each cell its own start offset', () => {
    expect(idleOffset(0)).toBe(0);
    expect(idleOffset(1)).not.toBe(idleOffset(2));
    expect(idleOffset(5)).toBeLessThan(3280);
  });
});

describe('what a dragon shows', () => {
  it('placed plays once from its start time, then goes back to idle', async () => {
    const t = await loaded();
    await t.a.want(2, 'placed');
    expect(t.a.view(2, 'placed', 1000, 0)?.clip).toBe('placed');
    t.clock.t = 1000 + 10_000;
    expect(t.a.view(2, 'placed', 1000, 0)?.clip).toBe('idle');
  });

  it('a library move (clip:wave, clip:think, a loop like clip:walk) plays from its start, and a once-only move ends on idle', async () => {
    const t = await loaded();
    expect(t.a.view(2, 'clip:wave', 1000, 0)?.clip).toBe('idle'); // not loaded yet: the dragon idles
    await t.a.want(2, 'wave');
    await t.a.want(2, 'think');
    await t.a.want(2, 'walk');
    expect(t.a.view(2, 'clip:wave', 1000, 0)?.clip).toBe('wave');
    expect(t.a.view(2, 'clip:think', 1000, 0)?.clip).toBe('think'); // think is a once-only move too (12 frames)
    expect(t.a.view(2, 'clip:walk', 1000, 0)?.clip).toBe('walk');
    t.clock.t = 1000 + 60_000;
    expect(['wave', 'think', 'walk'].map((n) => t.a.view(2, `clip:${n}`, 1000, 0)?.clip)).toEqual(['idle', 'idle', 'walk']); // a loop keeps going
  });

  it('a wrong move shows the puff with its cloud layer', async () => {
    const t = await loaded();
    await t.a.want(2, 'stink-puff');
    await t.a.want(2, 'stink-puff-cloud');
    const v = t.a.view(2, 'puff', 1000, 0);
    expect(v?.clip).toBe('stink-puff');
    expect(v?.cloud?.src).toContain('stink-puff-cloud');
    expect(v?.cloud?.origin).toMatch(/%/);
  });

  it('sleeps when asked (the game says when), not by a clock of its own', async () => {
    const t = await loaded();
    await t.a.want(2, 'sleep');
    expect(t.a.view(2, 'sleep', null, 0)?.clip).toBe('sleep');
    expect(t.a.view(2, 'idle', null, 0)?.clip).toBe('idle');
    t.clock.t += 10 * 60_000;
    expect(t.a.view(2, 'idle', null, 0)?.clip).toBe('idle');
    const sleepy = createAnimator({ fetchImpl: fakeFetch, decode: async () => true, isSleepy: () => true });
    await sleepy.load();
    await sleepy.want(2, 'sleep');
    expect(sleepy.view(2, 'idle', null, 0)?.clip).toBe('sleep');
  });

  it('cheer needs its sheet; without it the dragon idles', async () => {
    const t = await loaded();
    expect(t.a.view(2, 'cheer', null, 0)?.clip).toBe('idle');
    await t.a.want(2, 'cheer');
    expect(t.a.view(2, 'cheer', null, 0)?.clip).toBe('cheer');
  });

  it('shows the still under reduced motion', async () => {
    const t = await loaded();
    t.state.reduced = true;
    expect(t.a.view(2, 'idle', null, 0)).toBeNull();
  });
});

describe('the stink cloud keeps its own timing', () => {
  // A puff and its cloud may have different frame counts (dragon 01: a 13-frame puff, the shipped 10-frame cloud). The
  // cloud plays its own sequence from `startMs` after the puff begins (0 when absent) and is gone once it has played.
  const seqOf = (n: number, ms: number): [number, number][] => Array.from({ length: n }, (_, i) => [i, ms]);
  const clip = (img: string, n: number, extra: object = {}) => ({ img, cols: 6, rows: Math.ceil(n / 6), frames: n, cell: 192, seq: seqOf(n, 83), loop: false, ms: n * 83, anchor: [96, 186], ...extra });
  async function puffAnimator(cloudExtra: object) {
    const data = structuredClone(anim);
    const slot = data.slots['01'] as NonNullable<AnimData['slots'][string]>;
    slot.clips['stink-puff'] = clip('dragon-01-peach-blue_stink-puff.webp', 13) as never;
    slot.clips['stink-puff-cloud'] = clip('dragon-01-peach-blue_stink-puff-cloud.webp', 10, cloudExtra) as never;
    const clock = { t: 1000 };
    const a = createAnimator({ fetchImpl: async () => ({ ok: true, json: async () => data }), decode: async () => true, now: () => clock.t, isHidden: () => false, reducedMotion: () => false, requestFrame: () => 0, cancelFrame: () => undefined });
    await a.load();
    await a.want(0, 'stink-puff');
    await a.want(0, 'stink-puff-cloud');
    return { a, clock, at: (ms: number) => { clock.t = 1000 + ms; return a.view(0, 'puff', 1000, 0); } };
  }
  // Sheet positions: the puff is 6 x 3 (rows at 0, 50, 100%), the cloud 6 x 2 (rows at 0, 100%).
  const pos = (f: number, rows = 2): string => `${(f % 6) * 20}% ${(Math.floor(f / 6) / (rows - 1)) * 100}%`;

  it('starts with the puff and ends after its own last frame, while the puff plays on', async () => {
    const { at } = await puffAnimator({});
    expect(at(0)?.cloud?.pos).toBe(pos(0));
    expect(at(9 * 83 + 1)?.cloud?.pos).toBe(pos(9));
    const late = at(10 * 83 + 1);
    expect(late?.body.pos).toBe(pos(10, 3));
    expect(late?.cloud).toBeNull();
  });
  it('can start later: startMs in the cloud clip data', async () => {
    const { at } = await puffAnimator({ startMs: 250 });
    expect(at(100)?.cloud).toBeNull();
    expect(at(250)?.cloud?.pos).toBe(pos(0));
    expect(at(250 + 9 * 83 + 1)?.cloud?.pos).toBe(pos(9));
  });
  it('for the shipped dragons that share the timing, the cloud frame is the puff frame, as before, through the fade-out', async () => {
    const t = await loaded();
    await t.a.want(2, 'stink-puff');
    await t.a.want(2, 'stink-puff-cloud');
    const puff = anim.slots['03']?.clips['stink-puff'];
    for (let ms = 0; ms < (puff?.ms ?? 0) + BLEND_MS; ms += 17) {
      t.clock.t = 1000 + ms;
      const v = t.a.view(2, 'puff', 1000, 0);
      expect(v?.cloud?.pos, `${ms} ms`).toBe(v?.body.pos);
    }
  });
});

describe('a resting dragon is one frame, moved by CSS', () => {
  it('idle shows the same first frame at any time and needs no ticker', async () => {
    const t = await loaded();
    const a = t.a.view(2, 'idle', null, 0);
    expect(a).toMatchObject({ clip: 'idle', live: false, mix: 1, cloud: null });
    expect(a?.body.pos).toBe('0% 0%');
    for (const dt of [180, 700, 1500, 2000, 3279]) {
      t.clock.t = 1000 + dt;
      for (const off of [0, 640, 2100]) expect(t.a.view(2, 'idle', null, off)?.body).toEqual(a?.body);
    }
    expect(t.a.rest(2, 'idle')).toEqual(a?.body);
  });

  it('sleep shows one frame of the sleep sheet, the one the clip rests on, for adults and the young', async () => {
    const t = await loaded();
    expect(t.a.rest(2, 'sleep')).toBeNull(); // not decoded yet
    expect(t.a.view(2, 'sleep', null, 0)?.clip).toBe('idle');
    await t.a.want(2, 'sleep');
    await t.a.want(12, 'idle');
    await t.a.want(12, 'sleep');
    for (const slot of [2, 12]) {
      const a = t.a.view(slot, 'sleep', null, 0);
      expect(a).toMatchObject({ clip: 'sleep', live: false });
      expect(a?.body.src).toContain('_sleep.webp');
      expect(a?.body.pos).toBe('0% 0%');
      t.clock.t += 1150;
      expect(t.a.view(slot, 'sleep', null, 900)?.body).toEqual(a?.body);
      expect(t.a.rest(slot, 'sleep')).toEqual(a?.body);
    }
  });

  it('gives no resting frame under reduced motion', async () => {
    const t = await loaded();
    t.state.reduced = true;
    expect(t.a.rest(2, 'idle')).toBeNull();
  });
});

describe('a move blends over the resting dragon', () => {
  it('a one-time clip fades in over 90 ms, plays, holds its last frame while it fades out, then the dragon rests', async () => {
    const t = await loaded();
    await t.a.want(5, 'placed');
    const ms = anim.slots['06']?.clips.placed?.ms ?? 0; // the clip's own length: 10 frames of 62 ms
    expect(ms).toBe(620);
    const at = (dt: number) => {
      t.clock.t = 1000 + dt;
      return t.a.view(5, 'placed', 1000, 0);
    };
    expect(at(0)).toMatchObject({ clip: 'placed', live: true, mix: 0 });
    expect(at(45)?.mix).toBeCloseTo(0.5);
    expect(at(90)?.mix).toBe(1);
    expect(at(400)?.mix).toBe(1);
    const last = at(ms - 1)?.body;
    expect(at(ms)).toMatchObject({ clip: 'placed', live: true, mix: 1, body: last });
    expect(at(ms + 45)?.mix).toBeCloseTo(0.5);
    expect(at(ms + 45)?.body).toEqual(last);
    expect(at(ms + 90)).toMatchObject({ clip: 'idle', live: false });
  });

  it('a clip whose sheet has not decoded does not start: the dragon rests', async () => {
    const t = await loaded();
    expect(t.a.view(2, 'placed', 1000, 0)).toMatchObject({ clip: 'idle', live: false });
    expect(t.a.view(2, 'puff', 1000, 0)).toMatchObject({ clip: 'idle', live: false });
  });

  it('a looping move fades in from its start and stays; cheer (no start time) is simply on', async () => {
    const t = await loaded();
    await t.a.want(2, 'walk');
    await t.a.want(2, 'cheer');
    t.clock.t = 1045;
    expect(t.a.view(2, 'clip:walk', 1000, 0)?.mix).toBeCloseTo(0.5);
    t.clock.t = 9000;
    expect(t.a.view(2, 'clip:walk', 1000, 0)).toMatchObject({ clip: 'walk', live: true, mix: 1 });
    expect(t.a.view(2, 'cheer', null, 0)).toMatchObject({ clip: 'cheer', live: true, mix: 1 });
  });
});

describe('the ticker stops when nothing is animating', () => {
  const sub = (a: Animator): (() => void) => a.subscribe(() => undefined);

  it('asks for no frames with no subscribers, and wakes on a subscriber', async () => {
    const t = await loaded();
    t.a.wake();
    expect(t.a.state().ticking).toBe(false);
    sub(t.a);
    expect(t.a.state().ticking).toBe(true);
  });

  it('keeps ticking while subscribed and stops once the last subscriber leaves', async () => {
    const t = await loaded();
    const off = sub(t.a);
    t.run();
    expect(t.a.state().ticking).toBe(true);
    off();
    t.run();
    expect(t.a.state().ticking).toBe(false);
    expect(t.frames).toHaveLength(0);
  });

  it('stops while the tab is hidden and restarts when it is shown', async () => {
    const t = await loaded();
    sub(t.a);
    t.state.hidden = true;
    t.run();
    expect(t.a.state().ticking).toBe(false);
    t.state.hidden = false;
    t.a.wake();
    expect(t.a.state().ticking).toBe(true);
  });

  it('does not run at all under reduced motion', async () => {
    const t = await loaded();
    t.state.reduced = true;
    sub(t.a);
    expect(t.a.state().ticking).toBe(false);
  });

  it('stop() clears everything', async () => {
    const t = await loaded();
    sub(t.a);
    t.a.stop();
    expect(t.a.state()).toMatchObject({ ticking: false, subscribers: 0 });
  });
});

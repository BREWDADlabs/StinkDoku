import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';
import { createAnimator, idleOffset } from './anim';
import type { AnimData } from './animMath';
import { Dragon } from './Dragon';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;

const makeAnimator = (clock?: { t: number }) =>
  createAnimator({
    fetchImpl: async () => ({ ok: true, json: async () => anim }),
    decode: async () => true,
    requestFrame: () => 1,
    cancelFrame: () => undefined,
    ...(clock ? { now: () => clock.t } : {}),
  });

/** An animator with every clip a board dragon uses decoded, and a clock the test moves. */
async function readyAnimator(slot = 2) {
  const clock = { t: performance.now() };
  const animator = makeAnimator(clock);
  await animator.load();
  for (const c of ['placed', 'sleep', 'stink-puff', 'stink-puff-cloud', 'think']) await animator.want(slot, c);
  return { animator, clock };
}

const op = (el: Element | null): string => (el as HTMLElement | null)?.style.opacity ?? '';

describe('<Dragon> at rest: one frame that CSS moves', () => {
  it('an idle dragon is one frame in a breathing box, with its own delay, and asks for no frames', async () => {
    const { animator } = await readyAnimator();
    const host = document.createElement('div');
    await act(() => render(<><Dragon slot={2} index={3} animator={animator} /><Dragon slot={2} index={4} animator={animator} /></>, host));
    const [a, b] = [...host.querySelectorAll('.dragon')] as HTMLElement[];
    expect(a?.getAttribute('data-rest')).toBe('idle');
    expect(a?.querySelector('.rest > .anim.still')).not.toBeNull();
    expect((a?.querySelector('.still') as HTMLElement).style.backgroundPosition).toBe('0% 0%');
    expect(a?.querySelector('.clip')).toBeNull();
    expect(a?.querySelector('.zzz')).toBeNull();
    const delay = (el?: HTMLElement) => (el?.querySelector('.rest') as HTMLElement).style.getPropertyValue('--breath-delay');
    expect(delay(a)).toBe(`-${idleOffset(3)}ms`);
    expect(delay(b)).not.toBe(delay(a));
    expect(animator.state()).toMatchObject({ ticking: false, subscribers: 0 });
  });

  it('falling asleep keeps both frames in the box (CSS cross-fades them), shows the z, and still asks for no frames; waking goes back', async () => {
    const animator = makeAnimator();
    await animator.load(); // only the idle sheets yet: the dragon asks for its own sleep frame once it shows
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} state="idle" animator={animator} />, host));
    await act(() => Promise.resolve());
    const still = host.querySelector('.still');
    const snooze = host.querySelector('.snooze') as HTMLElement;
    expect(snooze.style.backgroundImage).toContain('_sleep.webp');
    await act(() => render(<Dragon slot={2} state="sleep" animator={animator} />, host));
    const box = host.querySelector('.dragon');
    expect(box?.getAttribute('data-rest')).toBe('sleep');
    expect(box?.getAttribute('data-clip')).toBe('sleep');
    expect(host.querySelector('.still')).toBe(still); // the same elements, so the opacity transition runs
    expect(host.querySelector('.snooze')).toBe(snooze);
    expect(host.querySelectorAll('.zzz svg.z')).toHaveLength(2);
    expect(animator.state()).toMatchObject({ ticking: false, subscribers: 0 });
    await act(() => render(<Dragon slot={2} state="idle" animator={animator} />, host));
    expect(host.querySelector('.dragon')?.getAttribute('data-rest')).toBe('idle');
    expect(host.querySelector('.still')).toBe(still);
    expect(host.querySelector('.zzz')).toBeNull();
  });

  it('a young dragon rests and sleeps the same way, with the z over its own head', async () => {
    const animator = makeAnimator();
    await animator.load();
    await animator.want(12, 'idle');
    await animator.want(12, 'sleep');
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} stage={2} state="sleep" animator={animator} />, host));
    const box = host.querySelector('.dragon');
    expect(box?.getAttribute('data-rest')).toBe('sleep');
    expect(box?.hasAttribute('data-young')).toBe(true);
    expect((host.querySelector('.snooze') as HTMLElement).style.backgroundImage).toContain('-s2_sleep.webp');
    expect(host.querySelector('.zzz')).not.toBeNull();
  });
});

describe('<Dragon> in a move: frames blended over the resting dragon', () => {
  it('a placed dragon fades its clip in over the resting frame, plays it on the ticker, fades out and lets the ticker go', async () => {
    const { animator, clock } = await readyAnimator(3);
    let tick: (() => void) | undefined;
    const subscribe = animator.subscribe;
    animator.subscribe = (fn) => {
      tick = () => fn(clock.t);
      return subscribe(fn);
    };
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={3} state="idle" animator={animator} />, host));
    clock.t = performance.now();
    await act(() => render(<Dragon slot={3} state="placed" animator={animator} />, host));
    const step = async (ms: number) => {
      clock.t += ms;
      await act(() => tick?.());
    };
    expect(animator.state().subscribers).toBe(1);
    await step(0);
    expect(Number(op(host.querySelector('.clip')))).toBeLessThan(0.5); // hardly there yet: the resting frame still shows
    expect(op(host.querySelector('.rest'))).toBe('');
    await step(200);
    expect(host.querySelector('.dragon')?.getAttribute('data-clip')).toBe('placed');
    expect(op(host.querySelector('.clip'))).toBe('1');
    expect(op(host.querySelector('.rest'))).toBe('0'); // fully covered: hidden, so no second dragon shows through
    await step(460); // 660 ms in: past the last frame (620 ms), fading out over the resting frame
    const mix = Number(op(host.querySelector('.clip')));
    expect(mix).toBeGreaterThan(0);
    expect(mix).toBeLessThan(1);
    expect(op(host.querySelector('.rest'))).toBe('');
    await step(100);
    expect(host.querySelector('.clip')).toBeNull();
    expect(host.querySelector('.dragon')?.getAttribute('data-clip')).toBe('idle');
    expect(animator.state().subscribers).toBe(0);
  });

  it('a move whose sheet is not decoded does not start until it is', async () => {
    const animator = makeAnimator();
    await animator.load();
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} state="clip:wave" animator={animator} />, host));
    await act(() => Promise.resolve());
    expect(animator.has(2, 'wave')).toBe(true);
    expect(host.querySelector('.dragon')?.getAttribute('data-clip')).toBe('wave');
    expect(Number(op(host.querySelector('.clip')))).toBeLessThan(0.5);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { createAnimator } from '../../brand/anim';
import type { AnimData } from '../../brand/animMath';
import type { Puzzle } from '../../core/puzzle';
import { Board } from './Board';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;
let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

async function ready(reduced = false) {
  const animator = createAnimator({
    fetchImpl: async () => ({ ok: true, json: async () => anim }),
    decode: async () => true,
    reducedMotion: () => reduced,
    requestFrame: () => 1,
    cancelFrame: () => undefined,
  });
  await animator.load();
  await animator.want(1, 'stink-puff');
  await animator.want(1, 'stink-puff-cloud');
  for (const slot of [0, 1, 2, 3]) for (const c of ['sleep', 'placed']) await animator.want(slot, c);
  return animator;
}

async function mount(props: Record<string, unknown>, animator: Awaited<ReturnType<typeof ready>>): Promise<void> {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<Board puzzle={PUZZLE} marks={Array(16).fill(0)} animator={animator} {...props} />, host));
}

describe('effects on the board', () => {
  it('cells in pulseCells get the pulse class', async () => {
    await mount({ pulseCells: [0, 1, 4] }, await ready());
    expect([...host.querySelectorAll('.pulse')].map((t) => t.getAttribute('data-index'))).toEqual(['0', '1', '4']);
  });

  it('a puff effect is drawn over its square from the dragon sheet, and is hidden from assistive tech', async () => {
    await mount({ fx: [{ id: 1, index: 5, slot: 1 }] }, await ready());
    const fx = host.querySelector('[data-index="5"] .puff-fx');
    expect(fx).not.toBeNull();
    expect(fx?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelectorAll('.puff-fx')).toHaveLength(1);
  });

  it('under reduced motion no puff is drawn at all (not even a still dragon)', async () => {
    await mount({ fx: [{ id: 1, index: 5, slot: 1 }] }, await ready(true));
    expect(host.querySelector('.puff-fx')).toBeNull();
    expect(host.querySelector('img')).toBeNull();
  });

  it('a board left alone puts its dragons to sleep without a frame loop; a dragon just placed still hops; awake they rest', async () => {
    const animator = await ready();
    const marks = Array(16).fill(0);
    marks[2] = marks[4] = 2; // DRAGON
    await mount({ marks, asleep: true }, animator);
    const rests = (): (string | null)[] => [...host.querySelectorAll('.dragon')].map((d) => d.getAttribute('data-rest'));
    expect(rests()).toEqual(['sleep', 'sleep']);
    expect(host.querySelectorAll('.dragon .zzz')).toHaveLength(2);
    expect(animator.state()).toMatchObject({ ticking: false, subscribers: 0 });
    await act(() => render(<Board puzzle={PUZZLE} marks={marks} animator={animator} asleep={false} />, host));
    expect(rests()).toEqual(['idle', 'idle']);
    expect(animator.state().subscribers).toBe(0);
    await act(() => render(<Board puzzle={PUZZLE} marks={marks} animator={animator} asleep popIndex={4} />, host));
    expect(host.querySelector('[data-index="4"] .dragon')?.getAttribute('data-clip')).toBe('placed');
    expect(host.querySelector('[data-index="2"] .dragon')?.getAttribute('data-clip')).toBe('sleep');
    expect(animator.state().subscribers).toBe(1);
  });
});

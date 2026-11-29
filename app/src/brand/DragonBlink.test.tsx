import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator } from './anim';
import type { AnimData } from './animMath';
import { Dragon } from './Dragon';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;

async function ready(slot: number, o: { hidden?: boolean; reduced?: boolean; data?: AnimData } = {}) {
  const animator = createAnimator({
    fetchImpl: async () => ({ ok: true, json: async () => o.data ?? anim }),
    decode: async () => true,
    requestFrame: () => 1,
    cancelFrame: () => undefined,
    isHidden: () => Boolean(o.hidden),
    reducedMotion: () => Boolean(o.reduced),
  });
  await animator.load();
  for (const c of ['placed', 'sleep', 'blink']) await animator.want(slot, c);
  return animator;
}

const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const clipOf = (host: Element): string | null | undefined => host.querySelector('.dragon')?.getAttribute('data-clip');
/** Moves the clock 100 ms at a time and collects every clip the dragon showed. */
async function clipsOver(host: Element, ms: number): Promise<Set<string>> {
  const seen = new Set<string>();
  for (let t = 0; t < ms; t += 100) {
    await tick(100);
    seen.add(clipOf(host) ?? '');
  }
  return seen;
}

describe('<Dragon> blinks now and then while it rests', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Math, 'random').mockReturnValue(0); // the shortest wait: 4 s
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('plays the blink clip after 4 to 9 s and goes back to rest after it', async () => {
    const animator = await ready(2);
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} animator={animator} />, host));
    expect(clipOf(host)).toBe('idle');
    await tick(3900);
    expect(clipOf(host)).toBe('idle');
    await tick(200);
    expect(clipOf(host)).toBe('blink');
    expect(host.querySelector('.clip')).not.toBeNull();
    await tick(600); // clip length plus its fade-out
    expect(clipOf(host)).toBe('idle');
  });

  it('never starts over another clip, and a dragon that is playing one has no blink pending', async () => {
    const animator = await ready(2);
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} state="placed" animator={animator} />, host));
    for (let i = 0; i < 6; i++) {
      await tick(1000);
      expect(clipOf(host)).not.toBe('blink');
    }
    expect(vi.getTimerCount()).toBe(0);
  });

});

describe('<Dragon> blink is paused when it must not move', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not blink while the app is in the background', async () => {
    const animator = await ready(2, { hidden: true });
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} animator={animator} />, host));
    await tick(30000);
    expect(clipOf(host)).toBe('idle');
  });

  it('shows the still only, with no timers, when Reduce motion is on', async () => {
    const animator = await ready(2, { reduced: true });
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} animator={animator} />, host));
    expect(host.querySelector('img')).not.toBeNull();
    expect(host.querySelector('.clip')).toBeNull();
    await tick(30000);
    expect(host.querySelector('.clip')).toBeNull();
  });

  it('a dragon without a blink clip never blinks and sets no timer', async () => {
    // Every shipped dragon has a blink now, so the data for this one is a copy with dragon 04's blink taken out.
    const without = structuredClone(anim);
    delete without.slots['04']?.clips.blink;
    const animator = await ready(3, { data: without });
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={3} animator={animator} />, host));
    expect(animator.clipOf(3, 'blink')).toBeUndefined();
    await tick(30000);
    expect(clipOf(host)).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('<Dragon> blink waits while the dragons keep still', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not blink while the page is still (no touch for a while), and blinks again after a touch', async () => {
    const animator = await ready(2);
    const host = document.createElement('div');
    document.documentElement.dataset.still = '1';
    try {
      await act(() => render(<Dragon slot={2} animator={animator} />, host));
      expect(await clipsOver(host, 20000)).toEqual(new Set(['idle']));
    } finally {
      delete document.documentElement.dataset.still;
    }
    expect(await clipsOver(host, 10000)).toContain('blink');
  });

  it.each([
    ['a sheet is open', '<div class="sheet-backdrop"></div>'],
    ['the pause cover is over the board', '<div class="board-wrap" inert></div>'],
  ])('does not blink while %s', async (_name, cover) => {
    const animator = await ready(2);
    const host = document.createElement('div');
    const over = document.createElement('div');
    over.innerHTML = cover;
    document.body.append(over);
    try {
      await act(() => render(<Dragon slot={2} animator={animator} />, host));
      expect(await clipsOver(host, 20000)).toEqual(new Set(['idle']));
    } finally {
      over.remove();
    }
  });
});

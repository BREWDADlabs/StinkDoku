import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnimData, Clip } from '../../brand/animMath';
import { AnimReview } from './AnimReview';
import { REVIEW_HASH, closeAnimReview, isReviewHash, openAnimReview } from './reviewHash';

const clip = (img: string, seq: [number, number][], loop = false): Clip => ({ img, cols: 4, rows: 1, cell: 192, seq, loop, ms: seq.reduce((a, s) => a + s[1], 0), anchor: [96, 186] });
const DATA: AnimData = {
  version: 1,
  cell: 192,
  winCell: 256,
  slots: {
    '01': { body: 'blue', clips: { idle: clip('b_idle.webp', [[0, 500], [1, 180], [2, 420]], true), placed: clip('b_placed.webp', [[0, 80], [3, 80]]) } },
    '03': { body: 'green', clips: { idle: clip('g_idle.webp', [[2, 500], [1, 180]], true), wave: clip('g_wave.webp', [[0, 100], [1, 100], [2, 100]]) } },
  },
};
const ok = async () => ({ ok: true, json: async () => DATA });

let host: HTMLElement | null = null;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = null;
  document.documentElement.classList.remove('dark');
  history.replaceState(null, '', location.pathname);
});

async function mount(fetchImpl: () => Promise<{ ok: boolean; json(): Promise<unknown> }> = ok, onClose = () => undefined) {
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<AnimReview fetchImpl={fetchImpl} autoplay={false} onClose={onClose} />, host as HTMLElement);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const q = <T extends Element = HTMLElement>(sel: string): T => host?.querySelector(sel) as T;
const named = (label: string): HTMLButtonElement => q<HTMLButtonElement>(`button[aria-label="${label}"]`);
const withText = (text: string): HTMLButtonElement => [...(host as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
const click = (b: HTMLElement): Promise<void> => act(() => b.click());
const pos = (): string => q('[data-fact="pos"]').textContent ?? '';
const layer = (name: string): HTMLElement | null => host?.querySelector(`.ar-big [data-layer="${name}"]`) ?? null;

describe('the animation review page', () => {
  it('lists every dragon by number and name and every clip of the chosen one', async () => {
    await mount();
    expect([...(host as HTMLElement).querySelectorAll('.ar-dragons button')].map((b) => b.textContent)).toEqual(['01 Edwin', '03 Theodore']);
    expect([...(host as HTMLElement).querySelectorAll('.ar-tile')].map((b) => b.getAttribute('data-clip'))).toEqual(['idle', 'placed']);
    await click(withText('03 Theodore'));
    expect([...(host as HTMLElement).querySelectorAll('.ar-tile')].map((b) => b.getAttribute('data-clip'))).toEqual(['idle', 'wave']);
    expect(withText('03 Theodore').getAttribute('aria-pressed')).toBe('true');
    expect(q('.ar-title').textContent).toBe('03 Theodore · idle');
  });

  it('shows the chosen clip large and at board size, drawn from its sheet, with the facts', async () => {
    await mount();
    await click(named('Clip placed'));
    expect(named('Clip placed').getAttribute('aria-pressed')).toBe('true');
    expect(layer('frame')?.style.backgroundImage).toContain('art/anim/b_placed.webp');
    expect(q('.ar-small .ar-sprite').style.width).toBe('56px');
    expect(q('.ar-big').style.flexBasis).toBe('256px');
    const facts = q('[data-fact="clip"]').textContent ?? '';
    expect(facts).toContain('2 frames');
    expect(facts).toContain('12.5 fps');
    expect(facts).toContain('0.16 s');
    expect(facts).toContain('plays once in the game');
  });

  it('steps one frame at a time, exactly', async () => {
    await mount();
    expect(pos()).toBe('Step 1 of 3 · sheet frame 0 · held 500 ms');
    await click(named('Step one frame forward'));
    expect(pos()).toBe('Step 2 of 3 · sheet frame 1 · held 180 ms');
    expect(layer('frame')?.style.backgroundPosition).toBe('33.33333333333333% 0%');
    await click(named('Step one frame back'));
    await click(named('Step one frame back'));
    expect(pos()).toContain('Step 3 of 3'); // looping is on: back from the first step is the last
    await click(withText('Loop'));
    await click(named('Step one frame forward'));
    expect(pos()).toContain('Step 3 of 3'); // looping off: it stops at the end
  });

  it('draws the onion skin and the still under the frame at 35 percent', async () => {
    await mount();
    await click(withText('03 Theodore'));
    await click(named('Clip wave'));
    expect(layer('onion')).toBeNull();
    expect(layer('still')).toBeNull();
    await click(named('Step one frame forward'));
    await click(withText('Onion skin'));
    expect(withText('Onion skin').getAttribute('aria-pressed')).toBe('true');
    expect(layer('onion')?.style.opacity).toBe('0.35');
    expect(layer('onion')?.style.backgroundPosition).toBe('0% 0%'); // the frame before
    await click(withText('Still under'));
    expect(layer('still')?.style.opacity).toBe('0.35');
    expect(layer('still')?.style.backgroundImage).toContain('g_idle.webp');
    expect(layer('still')?.style.backgroundPosition).toBe('66.66666666666666% 0%'); // the first idle frame is sheet frame 2
    const order = [...q('.ar-big .ar-sprite').children].map((c) => c.getAttribute('data-layer'));
    expect(order).toEqual(['still', 'onion', 'frame']);
  });

});

describe('the animation review controls', () => {
  it('has play, speed and the thumb controls, all with names', async () => {
    await mount();
    expect(named('Play').getAttribute('aria-pressed')).toBe('false');
    await click(named('Play'));
    expect(named('Pause').getAttribute('aria-pressed')).toBe('true');
    await click(named('Pause'));
    const speeds = [...(host as HTMLElement).querySelectorAll('[role="radiogroup"][aria-label="Speed"] [role="radio"]')] as HTMLElement[];
    expect(speeds.map((b) => b.textContent)).toEqual(['1x', '0.5x', '0.25x']);
    await click(speeds[2] as HTMLElement);
    expect(speeds.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    await click(named('Next clip'));
    expect(q('.ar-title').textContent).toBe('01 Edwin · placed');
    await click(named('Next clip'));
    expect(q('.ar-title').textContent).toBe('03 Theodore · idle');
    await click(named('Previous clip'));
    expect(q('.ar-title').textContent).toBe('01 Edwin · placed');
    await click(named('Next dragon'));
    expect(q('.ar-title').textContent).toBe('03 Theodore · idle');
    for (const b of (host as HTMLElement).querySelectorAll('button')) expect(b.getAttribute('aria-label') || b.textContent?.trim(), b.outerHTML).toBeTruthy();
  });

  it('switches light and dark, closes, and says so when the data cannot be loaded', async () => {
    const onClose = vi.fn();
    await mount(ok, onClose);
    await click(withText('Dark'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    await click(named('Close the animation review'));
    expect(onClose).toHaveBeenCalledTimes(1);
    render(null, host as HTMLElement);
    host?.remove();
    await mount(async () => ({ ok: false, json: async () => ({}) }));
    expect(q('[role="alert"]').textContent).toContain('could not be loaded');
  });
});

describe('the way in', () => {
  it('is the #anim-review hash: set, reload to open; cleared, reload to leave', () => {
    const reload = vi.fn();
    expect(isReviewHash('')).toBe(false);
    openAnimReview(reload);
    expect(location.hash).toBe(REVIEW_HASH);
    expect(isReviewHash(location.hash)).toBe(true);
    closeAnimReview(reload);
    expect(location.hash).toBe('');
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

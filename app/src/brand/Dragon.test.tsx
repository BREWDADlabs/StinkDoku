import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';
import { createAnimator } from './anim';
import type { AnimData } from './animMath';
import { Dragon } from './Dragon';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;

const makeAnimator = (reduced = false) =>
  createAnimator({
    fetchImpl: async () => ({ ok: true, json: async () => anim }),
    decode: async () => true,
    reducedMotion: () => reduced,
    requestFrame: () => 1,
    cancelFrame: () => undefined,
  });

describe('<Dragon>', () => {
  it('shows the still picture with no alt text until the sheets are ready', () => {
    const host = document.createElement('div');
    render(<Dragon slot={2} animator={makeAnimator()} />, host);
    const img = host.querySelector('img');
    expect(img?.getAttribute('src')).toBe('art/dragons/dragon-03-lavender-green.webp');
    expect(img?.getAttribute('alt')).toBe('');
    expect(host.querySelector('.anim')).toBeNull();
  });

  it('draws the sprite once the sheets have loaded', async () => {
    const animator = makeAnimator();
    await animator.load();
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} state="idle" animator={animator} />, host));
    const box = host.querySelector('.dragon');
    expect(box?.getAttribute('aria-hidden')).toBe('true');
    expect(box?.getAttribute('data-clip')).toBe('idle');
    expect(host.querySelector('.anim')).not.toBeNull();
    expect(host.querySelector('img')).toBeNull();
  });

  it('keeps the still picture under reduced motion', async () => {
    const animator = makeAnimator(true);
    await animator.load();
    const host = document.createElement('div');
    await act(() => render(<Dragon slot={2} animator={animator} />, host));
    expect(host.querySelector('img')).not.toBeNull();
    expect(host.querySelector('.anim')).toBeNull();
    expect(host.querySelector('.rest, .zzz')).toBeNull();
  });

  it('wraps the slot and sizes the box', () => {
    const host = document.createElement('div');
    render(<Dragon slot={11} size={48} animator={makeAnimator()} />, host); // 11 wraps over the nine dragons to slot 2
    expect(host.querySelector('img')?.getAttribute('src')).toContain('dragon-03-');
    expect((host.querySelector('.dragon') as HTMLElement).style.width).toBe('48px');
  });
});

import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { companionStage } from '../core/coach';
import { Egg } from './Egg';
import { Typewriter } from './Typewriter';

describe('the tutorial companion', () => {
  it('is an egg for levels 1 and 2, then a hatchling, young and teen, and the adult from level 9', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(companionStage)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect([companionStage(null), companionStage(0), companionStage(11), companionStage(250)]).toEqual([5, 5, 5, 5]);
  });
});

describe('Egg', () => {
  it('shows the still for its mood', () => {
    const host = document.createElement('div');
    render(<Egg mood="peek" />, host);
    expect(host.querySelector('img')?.getAttribute('src')).toBe('art/egg/egg-peek-key.webp');
    expect(host.querySelector('.egg')?.getAttribute('data-mood')).toBe('peek');
  });
});

describe('Typewriter', () => {
  afterEach(() => vi.useRealTimers());

  it('types the line out, and always keeps the whole line for screen readers', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    render(<Typewriter text="Hello there" msPerChar={10} />, host);
    expect(host.querySelector('.sr-only')?.textContent).toBe('Hello there');
    expect(host.querySelector('[aria-hidden="true"]')?.textContent).toBe('');
    await act(async () => {
      vi.advanceTimersByTime(30);
    });
    const part = host.querySelector('[aria-hidden="true"]')?.textContent ?? '';
    expect(part.length).toBeGreaterThan(0);
    expect(part.length).toBeLessThan('Hello there'.length);
    expect('Hello there'.startsWith(part)).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(host.querySelector('[aria-hidden="true"]')?.textContent).toBe('Hello there');
  });

  it('shows the whole line at once when instant (reduced motion)', () => {
    const host = document.createElement('div');
    render(<Typewriter text="Hello there" instant />, host);
    expect(host.querySelector('[aria-hidden="true"]')?.textContent).toBe('Hello there');
  });
});

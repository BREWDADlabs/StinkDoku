import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { HintPanel } from './HintPanel';

// When the hint's sentence is taller than the room and scrolls inside the panel, the panel says so: a fade at the bottom of the
// sentence (data-more) until the end is reached, so a half line is never mistaken for the whole sentence.
let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

describe('a hint whose sentence scrolls', () => {
  it('shows a fade at the bottom while there is more, and not once the end is reached', async () => {
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<HintPanel hint={{ kind: 'single', cells: [0], text: 'x' } as never} onMark={() => undefined} onDismiss={() => undefined} />, host));
    const text = host.querySelector('.hint-text') as HTMLElement;
    Object.defineProperty(text, 'clientHeight', { configurable: true, value: 40 });
    Object.defineProperty(text, 'scrollHeight', { configurable: true, value: 90 });
    Object.defineProperty(text, 'scrollTop', { configurable: true, writable: true, value: 0 });
    await act(() => void text.dispatchEvent(new Event('scroll')));
    expect(text.hasAttribute('data-more')).toBe(true);
    (text as unknown as { scrollTop: number }).scrollTop = 50;
    await act(() => void text.dispatchEvent(new Event('scroll')));
    expect(text.hasAttribute('data-more')).toBe(false);
    Object.defineProperty(text, 'scrollHeight', { configurable: true, value: 40 });
    await act(() => void text.dispatchEvent(new Event('scroll')));
    expect(text.hasAttribute('data-more'), 'nothing to scroll').toBe(false);
  });

  it('shows whole lines only: the sentence box is cut to a whole number of lines, never through the middle of one', async () => {
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<HintPanel hint={{ kind: 'single', cells: [0], text: 'x' } as never} onMark={() => undefined} onDismiss={() => undefined} />, host));
    const text = host.querySelector('.hint-text') as HTMLElement;
    text.style.lineHeight = '20px';
    Object.defineProperty(text, 'clientHeight', { configurable: true, value: 50 });
    Object.defineProperty(text, 'scrollHeight', { configurable: true, value: 90 });
    Object.defineProperty(text, 'scrollTop', { configurable: true, writable: true, value: 0 });
    await act(() => void text.dispatchEvent(new Event('scroll')));
    expect(text.style.maxHeight, 'two whole lines of 20 px, not 50 px').toBe('40px');
  });
});

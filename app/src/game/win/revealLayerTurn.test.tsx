import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryScene } from '../../platform/scenes';
import { createRevealController } from './reveal';
import { RevealLayer } from './RevealLayer';

const scene: LibraryScene = { id: 'tiny-test', name: 'Tiny test', alt: 'A tiny dragon test picture', file: 'tiny-test.webp', w: 1024, h: 768, source: 'bundled' };
let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
  vi.useRealTimers();
});

describe('the reveal layer turns the tiles', () => {
  const front = (i: number) => <span class="front-copy" data-i={i} />;
  it('draws the tiles face-up first and turns them after, so the flip is seen (not just the finished picture)', async () => {
    const atReflow: boolean[] = [];
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('reveal-layer')) atReflow.push(this.classList.contains('go'));
        return 0;
      },
    });
    try {
      const controller = createRevealController({ n: 5, reducedMotion: false });
      host = document.createElement('div');
      document.body.append(host);
      await act(() => render(<RevealLayer controller={controller} scene={scene} url="scenes/tiny-test.webp" n={5} front={front} />, host));
      expect(atReflow[0]).toBe(false);
      expect(host.querySelector('.reveal-layer')?.classList.contains('go')).toBe(true);
      const card = host.querySelector('.rv-card') as HTMLElement;
      expect(card.style.transitionDuration).not.toBe('0ms');
      // Replay: the tiles snap back face-up (no animation), then turn again.
      await act(() => controller.skip());
      atReflow.length = 0;
      await act(() => controller.replay());
      expect(atReflow[0]).toBe(false);
      expect(host.querySelector('.reveal-layer')?.classList.contains('go')).toBe(true);
    } finally {
      if (desc) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', desc);
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
    }
  });

});

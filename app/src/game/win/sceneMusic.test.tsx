import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryScene } from '../../platform/scenes';
import { useSceneMusic } from './sceneMusic';

const scene = (music?: string): LibraryScene => ({ id: 'x', name: 'x', alt: 'A long enough description.', file: 'x.webp', w: 1024, h: 1024, source: 'remote', ...(music ? { music } : {}) });

function Probe({ s, on }: { s: LibraryScene | null; on: boolean }) {
  useSceneMusic(s, on, 1);
  return null;
}

describe('a picture with music', () => {
  const made: { src: string; paused: boolean }[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    made.length = 0;
  });
  const stub = () =>
    vi.stubGlobal('Audio', function (this: Record<string, unknown>) {
      const rec = { src: '', paused: false };
      made.push(rec);
      Object.defineProperty(this, 'src', { get: () => rec.src, set: (v: string) => void (rec.src = v) });
      Object.assign(this, { play: () => Promise.resolve(), pause: () => void (rec.paused = true), removeAttribute: () => undefined, volume: 0, loop: false, preload: '' });
    });

  it('streams its file while showing, stops when it goes, and is silent with Music off or no music', () => {
    stub();
    const host = document.createElement('div');
    act(() => render(<Probe s={scene()} on />, host));
    act(() => render(<Probe s={scene('x.m4a')} on={false} />, host));
    expect(made).toHaveLength(0);
    act(() => render(<Probe s={scene('x.m4a')} on />, host));
    expect(made.map((m) => m.src)).toEqual(['https://d2x285nzbbia3z.cloudfront.net/x.m4a']);
    act(() => render(<Probe s={null} on />, host));
    expect(made[0]?.paused).toBe(true);
  });
});

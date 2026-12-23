import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAnimator } from '../../brand/anim';
import { WIN_SLOT, winTimeline } from '../../brand/animMath';
import { Ceremony } from './Ceremony';
import { createRevealController } from './reveal';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8'));

// A frame gap (hidden tab, locked phone, long jank) can step over the landing: the landing, which starts the picture reveal, still happens.
describe('ceremony after a stall', () => {
  it('fires the impact even if no frame was drawn between the impact and the end of the fly-in', async () => {
    const frames: (() => void)[] = [];
    const animator = createAnimator({ fetchImpl: async () => ({ ok: true, json: async () => anim }), decode: async () => true, requestFrame: (cb) => frames.push(cb), cancelFrame: () => undefined });
    await animator.load();
    for (const c of ['cheer', 'sit-down', 'fly-in', 'kick-impact-fx']) await animator.want(WIN_SLOT, c);
    const tl = winTimeline(animator.clipOf(WIN_SLOT, 'cheer') as never, animator.clipOf(WIN_SLOT, 'fly-in') as never);
    let t = 1000;
    const ctrl = createRevealController({ n: 5, reducedMotion: false, deferFlip: true });
    const onImpact = vi.fn((target: number) => ctrl.begin(target));
    const host = document.createElement('div');
    host.className = 'board-frame';
    document.body.append(host);
    await act(() => render(<Ceremony n={5} dragons={[]} regions={Array(25).fill(0)} animator={animator} random={() => 0} now={() => t} onImpact={onImpact} />, host));
    const tick = (): void => frames.splice(0).forEach((cb) => cb());
    t = 1000 + tl.impact - 30; // last frame drawn before the impact
    tick();
    t = 1000 + tl.flyEnd + 50; // next frame arrives after the fly-in clip is over (tab hidden / phone locked / long jank)
    tick();
    for (let i = 0; i < 600; i++) { t += 16; tick(); } // ten more seconds of frames
    expect(onImpact).toHaveBeenCalledTimes(1);
    expect(ctrl.phase.value).not.toBe('wait');
  });
});

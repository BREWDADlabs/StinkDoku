import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator } from '../../brand/anim';
import { WIN_SLOT, winTimeline, type AnimData } from '../../brand/animMath';
import { recordWin } from '../../core/winning';
import { defaultSave } from '../../platform/saveTypes';
import type { LibraryScene } from '../../platform/scenes';
import type { WinState } from '../store/win';
import { Ceremony } from './Ceremony';
import { ResultsSheet } from './ResultsSheet';
import { createRevealController } from './reveal';
import { RevealBar, RevealLayer } from './RevealLayer';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;
const scene: LibraryScene = { id: 'tiny-test', name: 'Tiny test', alt: 'A tiny dragon test picture', file: 'tiny-test.webp', w: 1024, h: 768, source: 'bundled' };
let host: HTMLElement;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  render(null, host);
  host.remove();
  vi.useRealTimers();
});

async function mount(node: preact.VNode): Promise<void> {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(node, host));
}

function winState(over: Partial<WinState['result']> = {}, mode: 'campaign' | 'daily' = 'campaign'): WinState {
  const { result } = recordWin(defaultSave(), { mode, level: mode === 'campaign' ? 4 : null, date: mode === 'daily' ? '2026-11-17' : null, puffs: 3, hintsUsed: 0, seconds: 75, n: 6 });
  return { result: { ...result, ...over }, mode, level: mode === 'campaign' ? 4 : null, date: null, milestone: false, n: 6 };
}

describe('what the results sheet says once', () => {
  it('a replay shows the best time beside the time', async () => {
    await mount(<ResultsSheet open win={winState({ firstTime: false, bestSeconds: 60 })} onNext={() => undefined} onLevels={() => undefined} onShare={() => undefined} />);
    expect([...host.querySelectorAll('.stat-label')].map((l) => l.textContent)).toEqual(['Time', 'Best time']);
  });

  it('a missed flame says why', async () => {
    const cases = [
      [{ hints: true, puffs: false, relaxed: false }, 'For 3 flames: use no hints.'],
      [{ hints: false, puffs: true, relaxed: false }, 'For 3 flames: lose no puffs.'],
      [{ hints: true, puffs: true, relaxed: false }, 'For 3 flames: use no hints and lose no puffs.'],
      [{ hints: false, puffs: false, relaxed: true }, 'Relaxed play earns one flame at most.'],
    ] as const;
    for (const [missed, line] of cases) {
      await mount(<ResultsSheet open win={{ ...winState({ stars: 1 }), missed }} onNext={() => undefined} onLevels={() => undefined} onShare={() => undefined} />);
      expect(host.textContent, line).toContain(line);
      render(null, host);
      host.remove();
    }
    await mount(<div />);
  });
});

describe('the results sheet', () => {
  it('shows the headline, flames, time, par and best time, with Next, Levels and Share', async () => {
    const calls: string[] = [];
    await mount(<ResultsSheet open win={winState()} onNext={() => calls.push('next')} onLevels={() => calls.push('levels')} onShare={() => calls.push('share')} />);
    const dialog = host.querySelector('[role=dialog]') as HTMLElement;
    expect(dialog.textContent).toContain('You’re on fire!');
    expect(dialog.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('3 of 3 flames');
    expect(dialog.textContent).toContain('1:15');
    expect(dialog.textContent).toContain('Par is 1:15');
    // Said once each: the time in its card (no sentence repeats it, no card repeats the flames above), and no best time
    // on a first win, where it could only be the same number again.
    expect(dialog.textContent?.match(/1:15/g)).toHaveLength(2); // the Time card and the par line, which is also 1:15 here
    expect(dialog.textContent).not.toContain('You finished in');
    expect(dialog.textContent).not.toContain('Best time');
    expect([...dialog.querySelectorAll('.stat-label')].map((l) => l.textContent)).toEqual(['Time']);
    expect(dialog.textContent).not.toContain('For 3 flames');
    const labels = [...dialog.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Next level', 'See all levels', 'Share']);
    for (const b of dialog.querySelectorAll('button')) await act(() => b.click());
    expect(calls).toEqual(['next', 'levels', 'share']);
  });

  it('inside the tutorial it also offers Skip the tutorial', async () => {
    const calls: string[] = [];
    await mount(<ResultsSheet open win={winState()} onNext={() => undefined} onLevels={() => undefined} onShare={() => undefined} onSkipTutorial={() => calls.push('skip')} />);
    const skip = [...host.querySelectorAll('[role=dialog] button')].find((b) => b.textContent === 'Skip the tutorial') as HTMLButtonElement;
    await act(() => skip.click());
    expect(calls).toEqual(['skip']);
  });

  it('a new best time says so; a daily has Done instead of Next and no level list', async () => {
    await mount(<ResultsSheet open win={winState({ newBestTime: true, firstTime: false })} onNext={() => undefined} onLevels={() => undefined} onShare={() => undefined} />);
    expect(host.textContent).toContain('New best time!');
    render(null, host);
    host.remove();
    await mount(<ResultsSheet open win={winState({}, 'daily')} onNext={() => undefined} onLevels={() => undefined} onShare={() => undefined} />);
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Done', 'Share']);
  });

  it('two flames get the plain headline', async () => {
    await mount(<ResultsSheet open win={winState({ stars: 2 })} onNext={() => undefined} onLevels={() => undefined} onShare={() => undefined} />);
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('All tucked in!');
  });
});

describe('the reveal layer and bar', () => {
  const front = (i: number) => <span class="front-copy" data-i={i} />;

  it('draws an n x n grid of cards, each with a front and a back slice, hidden from assistive tech', async () => {
    const controller = createRevealController({ n: 5, reducedMotion: false });
    await mount(<RevealLayer controller={controller} scene={scene} url="scenes/tiny-test.webp" n={5} front={front} />);
    expect(host.querySelectorAll('.rv-card')).toHaveLength(25);
    expect(host.querySelectorAll('.rv-front .front-copy')).toHaveLength(25);
    expect(host.querySelectorAll('.rv-back')).toHaveLength(25);
    expect(host.querySelector('.reveal-layer')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('.reveal-layer')?.classList.contains('go')).toBe(true);
  });

  it('shows the whole picture with its alt text when the flip is done', async () => {
    const controller = createRevealController({ n: 5, reducedMotion: false });
    await mount(<RevealLayer controller={controller} scene={scene} url="scenes/tiny-test.webp" n={5} front={front} />);
    expect(host.querySelector('.rv-whole.on')).toBeNull();
    await act(() => controller.skip());
    expect(host.querySelector('.rv-whole.on')?.getAttribute('aria-label')).toBe('A tiny dragon test picture');
    expect(host.querySelector('.rv-live')?.textContent).toContain('Picture revealed: A tiny dragon test picture');
  });

  it('the bar offers Skip while flipping, then Replay and Continue; none under reduced motion for Replay', async () => {
    const controller = createRevealController({ n: 5, reducedMotion: false });
    await mount(<RevealBar controller={controller} reducedMotion={false} />);
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Skip']);
    await act(() => (host.querySelector('button') as HTMLElement).click());
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Replay', 'Continue']);
    await act(() => controller.proceed());
    expect(host.querySelector('.reveal-bar')).toBeNull();
  });

  it('under reduced motion the bar has Continue only', async () => {
    const controller = createRevealController({ n: 5, reducedMotion: true });
    await mount(<RevealBar controller={controller} reducedMotion />);
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Continue']);
  });
});

describe('the ceremony', () => {
  it('green cheers, flies in and kicks once at the impact frame, with the picture starting from the kicked square', async () => {
    const frames: (() => void)[] = [];
    const animator = createAnimator({ fetchImpl: async () => ({ ok: true, json: async () => anim }), decode: async () => true, requestFrame: (cb) => frames.push(cb), cancelFrame: () => undefined });
    await animator.load();
    for (const c of ['cheer', 'sit-down', 'fly-in', 'kick-impact-fx']) await animator.want(WIN_SLOT, c);
    expect(animator.canWin()).toBe(true);
    const cheer = animator.clipOf(WIN_SLOT, 'cheer');
    const fly = animator.clipOf(WIN_SLOT, 'fly-in');
    const tl = winTimeline(cheer as never, fly as never);
    let t = 1000;
    const onImpact = vi.fn();
    host = document.createElement('div');
    host.className = 'board-frame';
    document.body.append(host);
    await act(() => render(<Ceremony n={5} dragons={[]} regions={Array(25).fill(0)} animator={animator} random={() => 0} now={() => t} onImpact={onImpact} />, host));
    expect(host.querySelector('.win-fx')?.getAttribute('aria-hidden')).toBe('true');
    const tick = (): void => frames.splice(0).forEach((cb) => cb());
    t = 1000 + tl.impact - 10;
    tick();
    expect(onImpact).not.toHaveBeenCalled();
    t = 1000 + tl.impact + 10;
    tick();
    expect(onImpact).toHaveBeenCalledTimes(1);
    expect(typeof onImpact.mock.calls[0]?.[0]).toBe('number');
    t = 1000 + tl.flyEnd + 500;
    tick();
    expect(onImpact).toHaveBeenCalledTimes(1);
  });

  it('is only offered when every win clip is ready and motion is allowed', async () => {
    const cold = createAnimator({ fetchImpl: async () => ({ ok: true, json: async () => anim }), decode: async () => true });
    await cold.load();
    expect(cold.canWin()).toBe(false);
  });
});

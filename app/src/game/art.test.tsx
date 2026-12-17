import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../brand/anim';
import { createPlay } from '../core/board';
import { levelPuzzle } from '../core/levels';
import { en } from '../brand/strings/en';
import type { LibraryScene } from '../platform/scenes';
import { FALLBACK_FRAME, UI_ART, UiArt, WIN_DRAGONS, WIN_DRAGON_DEFAULT, WIN_FRAME_PX, WinFrame, winFrameDragon, winFrameLayers, type UiArtName } from './art';
import { Coach, activeCoach } from './play/Coach';
import { LostSheet } from './play/Sheets';
import { createRevealController } from './win/reveal';
import { RevealLayer } from './win/RevealLayer';
import { VOICES } from '../brand/voices';

const root = (path: string): string => resolve(process.cwd(), path);
/** The pixel size in a WebP file's header: the extended format (every file with transparency) or a plain lossy one (a picture with none). */
function webpSize(file: string): { w: number; h: number } {
  const b = readFileSync(root(`app/static/${file}`));
  expect(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12)).toBe('RIFFWEBP');
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }; // the frame header after the 3-byte tag and start code
  expect(kind).toBe('VP8X');
  return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
}

let host: HTMLElement | null = null;
const page = (): HTMLElement => host as HTMLElement;
async function mount(node: preact.VNode): Promise<void> {
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  await act(() => render(node, el));
}
beforeEach(() => setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })));
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = null;
  setSharedAnimator(null);
  vi.useRealTimers();
});

describe('which dragon peeks over the win frame', () => {
  it('follows the level number, the same every time, and uses all nine dragons in turn (art numbers 1 to 9)', () => {
    expect(WIN_DRAGONS).toBe(9);
    expect(winFrameDragon(1)).toBe(1);
    expect(winFrameDragon(3)).toBe(3);
    expect(winFrameDragon(8)).toBe(8); // the eighth is the pocket dragon, art slot 08
    expect(winFrameDragon(9)).toBe(9);
    expect(winFrameDragon(10)).toBe(1);
    expect(winFrameDragon(137)).toBe(winFrameDragon(137));
    expect(new Set(Array.from({ length: 40 }, (_, i) => winFrameDragon(i + 1)))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]));
    expect(winFrameDragon(4)).not.toBe(winFrameDragon(5));
  });
  it('is dragon 03 when there is no level (the daily and other modes)', () => {
    expect(WIN_DRAGON_DEFAULT).toBe(3);
    for (const none of [null, undefined, 0, -2, 2.5, Number.NaN]) expect(winFrameDragon(none)).toBe(3);
  });
});

describe('the art files', () => {
  it('every illustration is on disk at the size the page declares', () => {
    for (const name of Object.keys(UI_ART) as UiArtName[]) expect(webpSize(`art/ui/${name}.webp`), name).toEqual(UI_ART[name]);
  });
  it('the frame and both layers of all nine dragons are on disk, square and the same size (so they line up)', () => {
    const files = new Set(Array.from({ length: WIN_DRAGONS }, (_, i) => [...winFrameLayers(winFrameDragon(i + 1), false), ...winFrameLayers(winFrameDragon(i + 1), true)]).flat());
    expect(files.size).toBe(2 + 2 * WIN_DRAGONS); // a light and a dark frame
    expect(webpSize(`art/ui/${FALLBACK_FRAME}.webp`)).toEqual({ w: WIN_FRAME_PX, h: WIN_FRAME_PX }); // the fallback
    for (const file of files) expect(webpSize(file), file).toEqual({ w: WIN_FRAME_PX, h: WIN_FRAME_PX });
  });
});

describe('an illustration', () => {
  it('is decoration: empty alt, lazy, with its own width and height', async () => {
    await mount(<UiArt name="waiting" />);
    const img = page().querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('art/ui/waiting.webp');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['457', '497']);
  });
  it('the out-of-puff sheet shows the loss picture above its buttons, and not when it is closed', async () => {
    const props = { canSecondWind: true, canSkip: false, onSecondWind: () => undefined, onTryAgain: () => undefined, onSkip: () => undefined };
    await mount(<LostSheet open {...props} />);
    const dialog = page().querySelector('[role=dialog]') as HTMLElement;
    const img = dialog.querySelector('img.ui-art-loss') as HTMLImageElement;
    // One dragon on the sheet: the pictured one (dragon 04, Gus) is the one that speaks.
    expect(dialog.querySelector('.performer, .dragon')).toBeNull();
    expect(dialog.textContent).toContain(`${VOICES[3]?.name} ${VOICES[3]?.mistake}`);
    expect(img.getAttribute('src')).toBe('art/ui/loss.webp');
    expect(img.getAttribute('alt')).toBe('');
    const firstButton = [...dialog.querySelectorAll('button')].find((b) => b.textContent === en['lose.secondWind']) as HTMLElement;
    expect(img.compareDocumentPosition(firstButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(() => render(<LostSheet open={false} {...props} />, page()));
    expect(page().querySelector('img.ui-art-loss')).toBeNull();
  });
  it('the coach bubble has the teacher on the left of the words', async () => {
    const step = activeCoach(1, createPlay(levelPuzzle(1)), 'campaign')!;
    await mount(<Coach step={step} onSkip={() => undefined} />);
    const img = page().querySelector('.coach > img.ui-art-coach') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('art/ui/coach.webp');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.compareDocumentPosition(page().querySelector('.coach-bubble') as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('the win frame', () => {
  const scene: LibraryScene = { id: 'tiny-test', name: 'Tiny test', alt: 'A tiny dragon test picture', file: 'tiny-test.webp', w: 1024, h: 768, source: 'bundled' };
  const front = (i: number) => <span data-i={i} />;

  it('stacks the dragon behind the rail, then the frame, then the fingertips, all hidden from assistive tech', async () => {
    await mount(<WinFrame dragon={7} />);
    const frame = page().querySelector('.win-frame') as HTMLElement;
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect([...frame.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['art/ui/win-dragon-07-behind.webp', 'art/ui/decor/win-frame-light.webp', 'art/ui/win-dragon-07-tips.webp']);
    expect([...frame.querySelectorAll('img')].every((i) => i.getAttribute('alt') === '')).toBe(true);
  });

  it('wears the dark-green frame of the dark theme, and falls back to the plain frame if its picture fails', async () => {
    document.documentElement.classList.add('dark');
    try {
      await mount(<WinFrame dragon={7} />);
      const img = page().querySelectorAll('.win-frame img')[1] as HTMLImageElement;
      expect(img.getAttribute('src')).toBe('art/ui/decor/win-frame-dark.webp');
      img.dispatchEvent(new Event('error'));
      expect(img.src).toContain('art/ui/win-frame.webp');
    } finally {
      document.documentElement.classList.remove('dark');
    }
  });

  it('is not there while the tiles turn, appears when the whole picture is up, and goes again for a replay', async () => {
    vi.useFakeTimers();
    const controller = createRevealController({ n: 5, reducedMotion: false });
    await mount(<RevealLayer controller={controller} scene={scene} url="scenes/tiny-test.webp" n={5} front={front} dragon={6} />);
    expect(controller.phase.value).toBe('flip');
    expect(page().querySelector('.win-frame')).toBeNull();
    await act(() => void vi.advanceTimersByTime(controller.plan.value.duration + 60));
    expect(controller.phase.value).toBe('shown');
    expect(page().querySelector('.rv-whole.on')).not.toBeNull();
    expect(page().querySelector('.win-frame')?.getAttribute('data-dragon')).toBe('6');
    expect(page().querySelector('.win-frame img')?.getAttribute('src')).toBe('art/ui/win-dragon-06-behind.webp');
    await act(() => controller.replay());
    expect(page().querySelector('.win-frame')).toBeNull();
    await act(() => controller.skip());
    expect(page().querySelector('.win-frame')).not.toBeNull();
  });

  it('with reduced motion the picture and the frame are there at once; with no dragon given it is dragon 03', async () => {
    const controller = createRevealController({ n: 5, reducedMotion: true });
    await mount(<RevealLayer controller={controller} scene={scene} url="scenes/tiny-test.webp" n={5} front={front} />);
    expect(page().querySelector('.win-frame')?.getAttribute('data-dragon')).toBe('3');
  });

  it('never takes a tap, and its fade lasts no time when motion is reduced', () => {
    const css = readFileSync(root('app/src/game/art.css'), 'utf8');
    expect(css).toMatch(/\.win-frame \{[^}]*pointer-events: none;[^}]*animation: win-frame-in var\(--t-med\)/);
    expect(readFileSync(root('app/src/brand/tokens.css'), 'utf8')).toMatch(/\[data-motion='reduce'\] \{[^}]*--t-med: 0ms/);
    expect(readFileSync(root('app/src/main.tsx'), 'utf8')).toContain("import './game/art.css';");
  });
});

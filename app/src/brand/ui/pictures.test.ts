import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ArtHost } from './artWatch';
import { CLAW_VARIANTS, clawUrl, watchPictures } from './pictures';

function fakeHost(dark = false): { host: ArtHost; asked: string[]; finish: (url: string, ok: boolean) => void; root: HTMLElement } {
  const root = document.createElement('html');
  if (dark) root.classList.add('dark');
  const pending = new Map<string, (ok: boolean) => void>();
  const asked: string[] = [];
  return { host: { root, load: (url, done) => (asked.push(url), pending.set(url, done)) }, asked, root, finish: (url, ok) => pending.get(url)?.(ok) };
}

describe('the painted marks', () => {
  it('every picture is shipped, and the flicker strip has ten frames of its own size', () => {
    for (const dark of [false, true]) for (const v of CLAW_VARIANTS) expect(existsSync('app/static' + clawUrl(v, dark)), clawUrl(v, dark)).toBe(true);
    for (const f of ['puff-full', 'puff-spent', 'flame-earned', 'flame-unearned', 'tile-texture', 'flame-flicker']) expect(existsSync(`app/static/art/ui/marks/${f}.webp`), f).toBe(true);
    const meta = JSON.parse(readFileSync('app/static/art/ui/marks/flame-flicker.json', 'utf8')) as { frames: number; fps: number; order: number[] };
    expect(meta.frames).toBe(10);
    expect(meta.fps).toBe(12);
    expect(meta.order).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
  it('a group is named only when all its pictures loaded; the flicker strip waits until idle', () => {
    const { host, asked, finish, root } = fakeHost();
    let later: (() => void) | null = null;
    watchPictures(host, (run) => (later = run));
    expect(asked).not.toContain('/art/ui/marks/flame-flicker.webp');
    finish('/art/ui/marks/flame-earned.webp', true);
    expect(root.dataset.pics).toBeUndefined();
    finish('/art/ui/marks/flame-unearned.webp', true);
    expect(root.dataset.pics).toBe('flames');
    later!();
    expect(asked).toContain('/art/ui/marks/flame-flicker.webp');
    finish('/art/ui/marks/puff-full.webp', true);
    finish('/art/ui/marks/puff-spent.webp', false);
    expect(root.dataset.pics).toBe('flames'); // a broken picture keeps its group on the old drawing
  });
  it('the claw marks follow the theme', () => {
    const { host, asked } = fakeHost(true);
    watchPictures(host, (run) => run());
    expect(asked).toContain('/art/ui/marks/claw-b-dark.webp');
    expect(asked).not.toContain('/art/ui/marks/claw-b.webp');
  });
});

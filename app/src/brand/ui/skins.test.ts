import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIRST_SKINS, PLAIN_SKINS, THEMED_SKINS, skinUrl, watchSkins, type SkinHost } from './skins';

/** A page whose pictures load (or fail) when the test says so. */
function fakeHost(dark = false): { host: SkinHost; asked: string[]; finish: (url: string, ok: boolean) => void; root: HTMLElement } {
  const root = document.createElement('html');
  if (dark) root.classList.add('dark');
  const pending = new Map<string, (ok: boolean) => void>();
  const asked: string[] = [];
  const host: SkinHost = { root, load: (url, done) => (asked.push(url), pending.set(url, done)) };
  return { host, asked, root, finish: (url, ok) => pending.get(url)?.(ok) };
}
const now = (run: () => void): void => run();

describe('which skin file a theme wears', () => {
  it('light and dark pictures for the themed skins, one picture for the rest', () => {
    expect(skinUrl('token', false)).toBe('/art/ui/skins/token-light.webp');
    expect(skinUrl('token', true)).toBe('/art/ui/skins/token-dark.webp');
    expect(skinUrl('btn-amber', true)).toBe('/art/ui/skins/btn-amber.webp');
    expect(skinUrl('tile-locked', false)).toBe('/art/ui/skins/tile-locked.webp');
  });
  it('every picture is shipped, and the slice of each skin is in the generated CSS', () => {
    const css = readFileSync('app/src/brand/ui/skin-slices.css', 'utf8');
    for (const dark of [false, true]) {
      for (const name of [...THEMED_SKINS, ...PLAIN_SKINS]) expect(existsSync('app/static' + skinUrl(name, dark)), skinUrl(name, dark)).toBe(true);
    }
    for (const name of [...THEMED_SKINS, ...PLAIN_SKINS].filter((n) => n !== 'tail')) expect(css, name).toContain(`--sl-${name}:`);
  });
  it('the first set is inside the offline budget: the skins Home and Play wear are a few tens of KB', () => {
    let bytes = 0;
    for (const dark of [false, true]) for (const name of FIRST_SKINS) bytes += readFileSync('app/static' + skinUrl(name, dark)).length;
    expect(bytes).toBeLessThan(100 * 1024);
  });
});

describe('watching the skins', () => {
  it('asks for the first set at once, the rest later, and names a skin only once its picture has loaded', () => {
    const { host, asked, finish, root } = fakeHost();
    let later: (() => void) | null = null;
    watchSkins(host, (run) => (later = run));
    expect([...asked].sort()).toEqual(FIRST_SKINS.map((n) => skinUrl(n, false)).sort());
    expect(root.dataset.skins).toBeUndefined();
    finish(skinUrl('btn-amber', false), true);
    expect(root.dataset.skins).toBe('btn-amber');
    expect(later).not.toBeNull();
    later!();
    expect(asked).toHaveLength(THEMED_SKINS.length + PLAIN_SKINS.length);
    finish(skinUrl('panel', false), true);
    expect(root.dataset.skins?.split(' ').sort()).toEqual(['btn-amber', 'panel']);
  });
  it('a picture that fails never gets its name, so the CSS look stays', () => {
    const { host, finish, root } = fakeHost();
    watchSkins(host, now);
    for (const n of [...THEMED_SKINS, ...PLAIN_SKINS]) finish(skinUrl(n, false), n !== 'token');
    const worn = root.dataset.skins?.split(' ') ?? [];
    expect(worn).not.toContain('token');
    expect(worn).toContain('panel');
  });
  it('the dark theme asks for the dark pictures', () => {
    const { host, asked } = fakeHost(true);
    watchSkins(host, now);
    expect(asked).toContain('/art/ui/skins/panel-dark.webp');
    expect(asked).not.toContain('/art/ui/skins/panel-light.webp');
  });
  it('a theme change loads the other pictures and wears them when they are ready', async () => {
    const { host, asked, finish, root } = fakeHost();
    watchSkins(host, now);
    for (const n of [...THEMED_SKINS, ...PLAIN_SKINS]) finish(skinUrl(n, false), true);
    expect(root.dataset.skins?.split(' ')).toContain('panel');
    root.classList.add('dark');
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toContain('/art/ui/skins/panel-dark.webp');
    expect(root.dataset.skins?.split(' ')).not.toContain('panel'); // not until the dark picture has loaded
    finish('/art/ui/skins/panel-dark.webp', true);
    expect(root.dataset.skins?.split(' ')).toContain('panel');
  });
});

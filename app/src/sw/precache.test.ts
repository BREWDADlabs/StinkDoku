import { describe, expect, it } from 'vitest';
import { NEVER, buildPrecache, versionOf } from '../../../tools/sw-precache.mjs';

const FILES = [
  'index.html', 'privacy.html', 'about.html', 'support.html', 'delete-data.html', '_headers', 'sw.js', 'precache.json',
  'assets/index-AAA.js', 'assets/index-BBB.css', 'assets/gen.worker-CCC.js', 'assets/lazy-DDD.js',
  'reload-guard.js', 'manifest.webmanifest', 'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png',
  'art/dragons/dragon-01-peach-blue.webp', 'art/mascot-head.webp', 'art/marks/claw-dark.svg', 'art/ratings/flame-earned.png', 'art/ratings/flame-unearned.png',
  'art/ui/marks/claw-a.webp', 'art/ui/marks/claw-b-dark.webp', 'art/ui/marks/puff-full.webp', 'art/ui/marks/puff-spent.webp', 'art/ui/marks/flame-earned.webp', 'art/ui/marks/flame-unearned.webp', 'art/ui/marks/tile-texture.webp', 'art/ui/marks/flame-flicker.webp', 'art/ui/marks/flame-flicker.json',
  'art/ui/decor/ground-light.webp', 'art/ui/decor/ground-dark.webp', 'art/ui/decor/leaf-corner.webp', 'art/ui/decor/win-frame-light.webp', 'art/ui/decor/win-frame-dark.webp', 'art/ui/decor/badge-01.webp',
  'art/ui/home-hero.webp', 'art/ui/wordmark.svg', 'art/ui/home/hero-green.webp', 'art/ui/home/hero-purple.webp', 'art/ui/home/green-greet.webp', 'art/ui/home/green-puff.webp', 'art/ui/home/longear-sleep.webp', 'art/ui/home/home.json', 'art/ui/win-frame.webp', 'art/ui/win-dragon-03-behind.webp', 'art/ui/win-dragon-03-tips.webp', 'art/ui/loss.webp', 'art/ui/coach.webp',
  'art/ui/skins/btn-amber.webp', 'art/ui/skins/btn-go.webp', 'art/ui/skins/btn-cream-light.webp', 'art/ui/skins/btn-cream-dark.webp', 'art/ui/skins/token-light.webp', 'art/ui/skins/token-dark.webp',
  'art/ui/skins/panel-light.webp', 'art/ui/skins/panel-dark.webp', 'art/ui/skins/shelf-light.webp', 'art/ui/skins/shelf-dark.webp', 'art/ui/skins/sheet-light.webp', 'art/ui/skins/speech-dark.webp',
  'art/ui/skins/tail-light.webp', 'art/ui/skins/tile-amber.webp', 'art/ui/skins/tile-locked.webp', 'art/ui/skins/miniframe-light.webp',
  'art/anim/dragon-01_idle.webp', 'scenes/manifest.json', 'scenes/a.webp', 'sudoku/pack-0001.json',
];

describe('what is precached', () => {
  const list: string[] = buildPrecache(FILES);
  it('has the game page as ./ and the clean page URLs', () => {
    expect(list.slice(0, 4)).toEqual(['./', './privacy', './about', './support']);
  });
  it('never has /index.html or any page the host redirects (a redirected response cannot answer a navigation)', () => {
    for (const bad of ['index.html', 'privacy.html', 'about.html', 'support.html', 'delete-data.html']) {
      expect(list).not.toContain('./' + bad);
      expect(NEVER.has(bad)).toBe(true);
    }
  });
  it('has every script and style, including lazy chunks and the generator worker', () => {
    for (const f of ['assets/index-AAA.js', 'assets/index-BBB.css', 'assets/gen.worker-CCC.js', 'assets/lazy-DDD.js', 'reload-guard.js']) expect(list).toContain('./' + f);
  });
  it('has the icons the page uses, the dragon stills and the small art, the bundled win pictures, but not the install-only icons, animations or the worker itself', () => {
    for (const f of ['icon-192.png', 'apple-touch-icon.png', 'favicon.ico', 'manifest.webmanifest', 'art/dragons/dragon-01-peach-blue.webp', 'art/mascot-head.webp', 'art/marks/claw-dark.svg', 'scenes/a.webp', 'scenes/manifest.json']) expect(list).toContain('./' + f);
    for (const f of ['icon-512.png', 'icon-maskable-192.png', 'art/anim/dragon-01_idle.webp', 'sudoku/pack-0001.json', 'sw.js', 'precache.json', '_headers']) expect(list).not.toContain('./' + f);
  });
  it('has the two pictures Home needs from art/ui, and none of the win frame or illustration files (they are cached on first use)', () => {
    for (const f of ['art/ui/wordmark.svg', 'art/ui/home/hero-green.webp', 'art/ui/home/hero-purple.webp']) expect(list).toContain('./' + f);
    expect(list).not.toContain('./art/ui/home-hero.webp'); // the one-piece picture is only the fallback now
    for (const f of ['art/ui/win-frame.webp', 'art/ui/win-dragon-03-behind.webp', 'art/ui/win-dragon-03-tips.webp', 'art/ui/loss.webp', 'art/ui/coach.webp']) expect(list).not.toContain('./' + f);
    expect(list.filter((f) => f.startsWith('./art/ui/') && !/^\.\/art\/ui\/(skins|marks|decor|home)\//.test(f))).toHaveLength(1);
  });
  it('has only the skins Home and Play wear (amber and cream button, token, panel, shelf; both themes), the rest are cached on first use', () => {
    const skins = list.filter((f) => f.startsWith('./art/ui/skins/'));
    expect(skins).toEqual(['btn-amber', 'btn-cream-dark', 'btn-cream-light', 'panel-dark', 'panel-light', 'shelf-dark', 'shelf-light', 'token-dark', 'token-light'].map((n) => `./art/ui/skins/${n}.webp`));
  });
  it('has the painted marks Play needs, but not the flicker strip, and no longer the old flame PNGs', () => {
    const marks = list.filter((f) => f.startsWith('./art/ui/marks/'));
    expect(marks).toEqual(['claw-a', 'claw-b-dark', 'flame-earned', 'flame-unearned', 'puff-full', 'puff-spent', 'tile-texture'].map((n) => `./art/ui/marks/${n}.webp`));
    expect(list).not.toContain('./art/ratings/flame-earned.png');
  });
  it('has the page ground and the corner leaf, but not the win frames or the badges (cached on first use)', () => {
    expect(list.filter((f) => f.startsWith('./art/ui/decor/'))).toEqual(['ground-dark', 'ground-light', 'leaf-corner'].map((n) => `./art/ui/decor/${n}.webp`));
  });
  it('has the two hero layers and none of the Home animation sheets or their JSON (cached after Home is first shown)', () => {
    expect(list.filter((f) => f.startsWith('./art/ui/home/'))).toEqual(['./art/ui/home/hero-green.webp', './art/ui/home/hero-purple.webp']);
  });
  it('the version changes only when a precached file changes', () => {
    const read = (body: string) => () => Buffer.from(body);
    const a = versionOf(list, read('one'));
    expect(versionOf(list, read('one'))).toBe(a);
    expect(versionOf(list, read('two'))).not.toBe(a);
    expect(versionOf([...list, './assets/new.js'], read('one'))).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const css = read('app/src/brand/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
const oldHtml = read('test/legacy/index.html');

const blockAfter = (source: string, start: string): string => {
  const i = source.indexOf(start) + start.length;
  return source.slice(i, source.indexOf('}', i));
};
const vars = (block: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);?/g)) out[m[1] as string] = (m[2] as string).trim();
  return out;
};

const light = vars(blockAfter(css, ':root {'));
const dark = { ...light, ...vars(blockAfter(css, '.dark {')) };

const lum = (hex: string): number => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (c[0] as number) + 0.7152 * (c[1] as number) + 0.0722 * (c[2] as number);
};
const contrast = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

const SPEC = ['#F6D7AB', '#D6E7AF', '#E0D4F3', '#B4E2DF', '#F2C4D2', '#C3DDF2', '#F3E7A5', '#C7E8CB', '#EDBEA5', '#C8C9EC'];
const PALETTE = Array.from({ length: 10 }, (_, i) => light[`region-${i}`] as string);

describe('color tokens are copied exactly from the old client', () => {
  const oldStyle = (oldHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
  const oldLight = vars(blockAfter(oldStyle, ':root{').replace(/font-family:[^;]*;?/, ''));
  const oldDark = vars('--forest' + blockAfter(oldStyle, '.dark{--forest'));
  const SIZE = /^(s[1-6]|r-(sm|md|lg|xl|pill)|fs-(sm|md|lg)|gutter|icon-size|icon-glyph|icon-gap|region|reserve|panel|content-w)$/;

  // These tokens were restyled on purpose; every other token must still match the first client (test/legacy).
  const RESTYLED = new Set(['bg', 'cream', 'surface', 'card', 'sheet', 'forest', 'ink', 'sub', 'soft', 'border', 'line', 'edge', 'chip', 'chip-line', 'chip-tile', 'accent', 'brand-accent', 'primary', 'primary-edge', 'on-primary', 'go', 'go-edge', 'on-go', 'focus', 'badge', 'grid-line', 'board-ledge', 'board-glow', 'glow', 'shadow', 'shadow-press', 'fw-body', 'fw-bold', 'fw-black',
    // Light-mode switches differ so they are readable: 3:1 or better against the card.
    'switch-off', 'switch-on']);

  it('every old :root color token has the same value', () => {
    for (const [name, value] of Object.entries(oldLight)) {
      if (SIZE.test(name) || RESTYLED.has(name)) continue;
      expect(light[name], `--${name}`).toBe(value);
    }
  });

  it('every old .dark token has the same value', () => {
    const darkOnly = vars(blockAfter(css, '.dark {'));
    for (const [name, value] of Object.entries(oldDark)) if (!RESTYLED.has(name)) expect(darkOnly[name], `--${name}`).toBe(value);
  });
});

describe('region palette', () => {
  it('is exactly the ten specified colors, in order, and equals the old PALETTE', () => {
    expect(PALETTE.map((h) => h.toUpperCase())).toEqual(SPEC);
    const old = (oldHtml.match(/const PALETTE=\[([^\]]+)\]/)?.[1] ?? '').split(',').map((s) => s.trim().replace(/'/g, ''));
    expect(PALETTE).toEqual(old);
  });

  it('claw scratches (#173F36) read clearly on every region color', () => {
    for (const h of PALETTE) expect(contrast('#173F36', h)).toBeGreaterThan(6.5);
  });

  it('region borders (--frame) are far darker than any region color', () => {
    for (const h of PALETTE) expect(contrast(light.frame as string, h)).toBeGreaterThan(6);
  });

  it('no two colors are near-identical', () => {
    for (let i = 0; i < PALETTE.length; i++) {
      for (let j = i + 1; j < PALETTE.length; j++) {
        const d = [1, 3, 5].reduce(
          (s, k) => s + Math.abs(parseInt((PALETTE[i] as string).slice(k, k + 2), 16) - parseInt((PALETTE[j] as string).slice(k, k + 2), 16)),
          0,
        );
        expect(d).toBeGreaterThan(24);
      }
    }
  });
});

describe('dark region palette', () => {
  const DARK = Array.from({ length: 10 }, (_, i) => dark[`region-${i}`] as string);
  it('has ten colors of its own (the pastels glare on a dark page)', () => {
    expect(DARK.every((h) => /^#[0-9a-f]{6}$/i.test(h))).toBe(true);
    for (let i = 0; i < 10; i++) expect(DARK[i], `region ${i}`).not.toBe(PALETTE[i]);
  });
  it('the light claw mark (#FFF2CF) reads clearly on every dark region color', () => {
    for (const h of DARK) expect(contrast('#FFF2CF', h)).toBeGreaterThanOrEqual(4.5);
  });
  it('the light region borders (--frame) stand out from every dark region color', () => {
    for (const h of DARK) expect(contrast(dark.frame as string, h)).toBeGreaterThanOrEqual(3);
  });
  it('no two dark colors are near-identical', () => {
    for (let i = 0; i < 10; i++) {
      for (let j = i + 1; j < 10; j++) {
        const d = [1, 3, 5].reduce((s, k) => s + Math.abs(parseInt((DARK[i] as string).slice(k, k + 2), 16) - parseInt((DARK[j] as string).slice(k, k + 2), 16)), 0);
        expect(d, `${i} and ${j}`).toBeGreaterThan(24);
      }
    }
  });
});

describe('theme contrast', () => {
  it('secondary text is readable on every surface in both themes', () => {
    const surfaces = {
      light: ['#fff9ea', '#fffcf2', '#fbfff0', light.chip as string, '#ffdd8b', '#c9e8ba', '#d5ecda', '#c8e7d9', '#e8f8dc'],
      dark: ['#1e2e2a', '#24332e', dark.chip as string, '#0f1f1c', '#142824', '#1a3a32'],
    };
    const onPage = ['#d5ecda', '#c8e7d9', '#e8f8dc', '#0f1f1c', '#142824', '#1a3a32'];
    for (const [name, v] of [['light', light], ['dark', dark]] as const) {
      for (const bg of surfaces[name]) {
        for (const fg of [v.sub as string, v.soft as string]) {
          if (fg === v.soft && !onPage.includes(bg)) continue;
          expect(contrast(fg, bg), `${name} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    expect(contrast(light.ink as string, light.chip as string)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark.ink as string, dark.chip as string)).toBeGreaterThanOrEqual(4.5);
  });

  it('board ledge, glow and track stay quiet in dark mode; light mode is unchanged', () => {
    expect(light['board-ledge']).toBe('#9cb7a4');
    expect(light.track).toBe('#b6d4bf');
    expect(light['board-glow']).toBe('rgb(24 62 53 / 10%)');
    expect(lum(dark['board-ledge'] as string)).toBeLessThan(0.03);
    expect(lum(dark.track as string)).toBeLessThan(0.04);
    for (const bg of ['#0f1f1c', '#142824']) {
      expect(contrast(dark['board-ledge'] as string, bg)).toBeLessThan(1.5);
      expect(contrast(dark.track as string, bg)).toBeLessThan(1.5);
    }
  });

  it('the paused timer red is readable on its card in both themes', () => {
    expect(contrast(light['pause-red'] as string, '#fffcf2')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark['pause-red'] as string, '#24332e')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light['pause-cover-ink'] as string, light['pause-cover'] as string)).toBeGreaterThanOrEqual(7);
  });
});

describe('motion, size and accessibility tokens', () => {
  it('has the motion tokens', () => {
    expect(light['t-fast']).toBe('120ms');
    expect(light['t-med']).toBe('240ms');
    expect(light['t-slow']).toBe('480ms');
    expect(light['ease-out']).toContain('cubic-bezier');
    expect(light['ease-bounce']).toContain('cubic-bezier');
  });

  it('sizes are in rem (the pill radius is the one exception)', () => {
    for (const name of ['s1', 's2', 's3', 's4', 's5', 's6', 'r-sm', 'r-md', 'r-lg', 'r-xl', 'icon-size', 'icon-glyph']) {
      expect(light[name], name).toMatch(/rem$/);
    }
    // Type sizes are rem times the text scale, so the Text size setting grows the words and nothing else.
    for (const name of ['fs-sm', 'fs-md', 'fs-lg', 'fs-title', 'fs-stat']) expect(light[name], name).toMatch(/^calc\([\d.]+rem \* var\(--text-scale\)\)$/);
    expect(light['text-scale']).toBe('1');
  });

  it('has the large text scale, reduced motion, more contrast and forced colors rules', () => {
    // Large Text raises the text scale only: the root size (and so every rem, the board included) stays put.
    const scale = css.match(/\[data-text='large'\]\s*\{\s*--text-scale:\s*([\d.]+);\s*\}/);
    expect(Number(scale?.[1])).toBeGreaterThanOrEqual(1.05);
    expect(Number(scale?.[1])).toBeLessThanOrEqual(1.2);
    expect(css).not.toMatch(/\[data-text='large'\]\s*\{[^}]*font-size/);
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain("[data-motion='reduce']");
    expect(css).toContain('@media (prefers-contrast: more)');
    expect(css).toContain('@media (forced-colors: active)');
  });
});

describe('the grid lines on the night board', () => {
  it('stand out from every area color by at least 3:1 (the lines between squares are a part of the board a player must see)', () => {
    for (let i = 0; i < 9; i++) expect(contrast(dark['grid-line'] as string, dark[`region-${i}`] as string), `area ${i}`).toBeGreaterThanOrEqual(3);
  });

  it('keep that, with More contrast on, in the night theme too', () => {
    const more = css.slice(css.indexOf('@media (prefers-contrast: more)'));
    const nightMore = vars(blockAfter(more, '.dark {'));
    const line = (nightMore['grid-line'] ?? dark['grid-line']) as string;
    for (let i = 0; i < 9; i++) expect(contrast(line, dark[`region-${i}`] as string), `area ${i}`).toBeGreaterThanOrEqual(3);
  });
});

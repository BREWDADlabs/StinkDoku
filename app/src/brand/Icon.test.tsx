import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { Icon } from './Icon';
import { ICONS, ICON_NAMES } from './icons';

const mount = (node: preact.VNode): HTMLElement => {
  const host = document.createElement('div');
  render(node, host);
  return host;
};

describe('icons', () => {
  it('has the 52 icons of the old client', () => {
    expect(ICON_NAMES).toHaveLength(52);
  });

  it('every icon renders an aria-hidden svg with its shapes', () => {
    for (const name of ICON_NAMES) {
      const svg = mount(<Icon name={name} />).querySelector('svg');
      expect(svg, name).not.toBeNull();
      expect(svg?.getAttribute('aria-hidden'), name).toBe('true');
      expect(svg?.getAttribute('viewBox'), name).toBe('0 0 24 24');
      expect(svg?.children.length, name).toBe(ICONS[name]?.length);
    }
  });

  it('inline icons get the text-sized class', () => {
    expect(mount(<Icon name="flame" inline />).querySelector('svg')?.getAttribute('class')).toBe('i ii');
    expect(mount(<Icon name="flame" />).querySelector('svg')?.getAttribute('class')).toBe('i');
  });

  it("'dragon' is the mascot picture with no alt text, not a line icon", () => {
    const host = mount(<Icon name="dragon" />);
    expect(host.querySelector('svg')).toBeNull();
    const img = host.querySelector('img');
    expect(img?.getAttribute('src')).toBe('art/mascot-head.webp');
    expect(img?.getAttribute('alt')).toBe('');
  });

  it('an unknown name draws an empty svg, never text', () => {
    const host = mount(<Icon name="nope" />);
    expect(host.querySelector('svg')?.children.length).toBe(0);
    expect(host.textContent).toBe('');
  });

  it('draws exactly the shapes of the old ICON table', () => {
    const html = readFileSync(resolve(process.cwd(), 'test/legacy/index.html'), 'utf8');
    const old = JSON.parse(html.match(/const ICON=(\{[\s\S]*?\});\n/)?.[1] ?? '{}') as Record<string, string>;
    expect(Object.keys(old).sort()).toEqual([...ICON_NAMES].sort());
    for (const [name, markup] of Object.entries(old)) {
      const rebuilt = (ICONS[name] ?? [])
        .map((s) => `<${s.tag}${Object.entries(s.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}/>`)
        .join('');
      expect(rebuilt, name).toBe(markup);
    }
  });
});

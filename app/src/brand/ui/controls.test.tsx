import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './Button';
import { Confetti } from './Confetti';
import { Flames, Puffs, puffLabel } from './Meters';
import { Toast, showToast, toastMessage } from './Toast';
import { ListRow, ProgressBar, Segmented, StatCard, Toggle } from './controls';
import { createAnimator, setSharedAnimator } from '../anim';
import { KitScreen } from './KitScreen';

let host: HTMLElement;
const mount = async (node: preact.VNode): Promise<HTMLElement> => {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(node, host));
  return host;
};
afterEach(() => {
  render(null, host);
  host.remove();
  vi.useRealTimers();
});

describe('buttons', () => {
  it('Button is a real button and fires onClick; disabled does not', async () => {
    let n = 0;
    await mount(<Button onClick={() => n++}>Play</Button>);
    await act(() => (host.querySelector('button') as HTMLElement).click());
    expect(n).toBe(1);
    render(null, host);
    await act(() => render(<Button disabled onClick={() => n++}>Play</Button>, host));
    expect((host.querySelector('button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('IconButton needs a label, hides its icon, and is at least 44 x 44 px', async () => {
    await mount(<IconButton icon="hint" label="Hint" />);
    const b = host.querySelector('button') as HTMLElement;
    expect(b.getAttribute('aria-label')).toBe('Hint');
    expect(b.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const css = readFileSync(resolve(process.cwd(), 'app/src/brand/ui/ui.css'), 'utf8');
    const rule = css.match(/\.icon-btn \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('min-width: 2.75rem');
    expect(rule).toContain('min-height: 2.75rem');
  });

  it('IconButton shows its pressed state', async () => {
    await mount(<IconButton icon="pause" label="Pause" pressed />);
    expect(host.querySelector('button')?.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Toggle and Segmented', () => {
  it('Toggle is a switch with aria-checked and flips on click', async () => {
    let value = false;
    await mount(<Toggle label="Sounds" checked={false} onChange={(v) => (value = v)} />);
    const sw = host.querySelector('[role=switch]') as HTMLElement;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.textContent).toContain('Sounds');
    await act(() => sw.click());
    expect(value).toBe(true);
  });

  it('Segmented is a radio group; arrows move the choice', async () => {
    let value = 'a';
    const options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }];
    await mount(<Segmented label="Pick" value="a" options={options} onChange={(v) => (value = v)} />);
    expect(host.querySelector('[role=radiogroup]')?.getAttribute('aria-label')).toBe('Pick');
    const radios = [...host.querySelectorAll('[role=radio]')];
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    await act(() => {
      radios[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(value).toBe('b');
    await act(() => {
      radios[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(value).toBe('c');
  });
});

describe('rows, progress and stats', () => {
  it('ListRow is a button with a chevron when clickable, a plain row otherwise', async () => {
    let n = 0;
    await mount(<ListRow label="Stats" detail="Times" icon="stats" onClick={() => n++} />);
    await act(() => (host.querySelector('button') as HTMLElement).click());
    expect(n).toBe(1);
    render(null, host);
    await act(() => render(<ListRow label="Version" />, host));
    expect(host.querySelector('button')).toBeNull();
  });

  it('ProgressBar exposes value, min and max', async () => {
    await mount(<ProgressBar label="Dragons" value={3} max={6} />);
    const bar = host.querySelector('[role=progressbar]') as HTMLElement;
    expect(bar.getAttribute('aria-valuenow')).toBe('3');
    expect(bar.getAttribute('aria-valuemax')).toBe('6');
    expect(bar.getAttribute('aria-label')).toBe('Dragons');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('50%');
  });

  it('StatCard shows a label and a value', async () => {
    await mount(<StatCard label="TIME">1:32</StatCard>);
    expect(host.textContent).toContain('TIME');
    expect(host.textContent).toContain('1:32');
  });
});

describe('meters and effects', () => {
  it('Flames is one labeled image with three flames', async () => {
    await mount(<Flames count={2} />);
    const img = host.querySelector('[role=img]') as HTMLElement;
    expect(img.getAttribute('aria-label')).toBe('2 of 3 flames');
    expect(img.querySelectorAll('svg')).toHaveLength(3);
    expect(img.querySelectorAll('.flame.on')).toHaveLength(2);
    expect(img.querySelectorAll('.flame.off')).toHaveLength(1);
    expect([...img.querySelectorAll('svg')].every((s) => s.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('Puffs reads "N puffs of puff power remain"', async () => {
    await mount(<Puffs left={1} />);
    expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('1 puff of puff power remains');
    expect(host.querySelectorAll('svg.puff.empty')).toHaveLength(2);
    expect(puffLabel(3)).toBe('3 puffs of puff power remain');
    expect(puffLabel(0)).toBe('0 puffs of puff power remain');
  });

  it('Puffs says so when one is lost, and stays quiet until then', async () => {
    await mount(<Puffs left={3} />);
    expect(host.querySelector('[role=status]')?.textContent).toBe('');
    await act(() => render(<Puffs left={2} />, host));
    expect(host.querySelector('[role=status]')?.textContent).toBe('1 puff lost. 2 puffs of puff power remain');
  });

  it('Confetti is decorative and the CSS hides it under reduced motion', async () => {
    await mount(<Confetti count={10} />);
    expect(host.querySelector('.confetti')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelectorAll('.confetti-piece')).toHaveLength(10);
    const css = readFileSync(resolve(process.cwd(), 'app/src/brand/ui/ui.css'), 'utf8');
    expect(css).toContain('prefers-reduced-motion');
  });
});

describe('Toast', () => {
  it('is a polite live region that is always in the page', async () => {
    await mount(<Toast />);
    const region = host.querySelector('[role=status]') as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(host.querySelector('.toast')).toBeNull();
  });

  it('shows a message, then clears it', async () => {
    vi.useFakeTimers();
    await mount(<Toast />);
    await act(() => showToast('Timer resumed', 1000));
    expect(host.textContent).toBe('Timer resumed');
    await act(() => {
      vi.advanceTimersByTime(1001);
    });
    expect(toastMessage.value).toBe('');
    expect(host.querySelector('.toast')).toBeNull();
  });
});

describe('kit screen', () => {
  it('shows every kind of piece', async () => {
    // No network in tests: the dragon in the kit uses an animator whose sheets never load.
    setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
    await mount(<KitScreen />);
    for (const sel of ['.btn', '.icon-btn', '[role=switch]', '[role=radiogroup]', '.list-row', '[role=progressbar]', '.stat', '.flames', '.puffs', '.dragon', '[role=status]']) {
      expect(host.querySelector(sel), sel).not.toBeNull();
    }
    setSharedAnimator(null);
  });
});

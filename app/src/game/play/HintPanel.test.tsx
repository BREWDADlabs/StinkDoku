import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../brand/strings/en';
import type { Hint } from '../../core/hints';
import { HintPanel, canMarkHint } from './HintPanel';

let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

const none = { rows: [], cols: [], regions: [], cells: [] };
const step = (technique: 'single' | 'line' | 'reach' | 'set', placement = false): Hint => ({
  kind: 'step', cells: [3, 4], highlight: none, technique, textKey: `hint.${technique}`, placement,
});

async function mount(hint: Hint, onMark = vi.fn(), onDismiss = vi.fn()) {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<HintPanel hint={hint} onMark={onMark} onDismiss={onDismiss} />, host));
  return { onMark, onDismiss };
}

describe('the hint panel', () => {
  it('says the sentence for each technique, politely announced', async () => {
    for (const technique of ['single', 'line', 'reach', 'set'] as const) {
      await mount(step(technique));
      const text = host.querySelector('[role=status]');
      expect(text?.getAttribute('aria-live')).toBe('polite');
      expect(text?.textContent).toBe(en[`hint.${technique}`]);
      render(null, host);
      host.remove();
    }
  });

  it('says the scratch sentence for a bad claw and the old reason for the fallback', async () => {
    await mount({ kind: 'fixMark', cells: [3], highlight: none, textKey: 'hint.fixMark' });
    expect(host.textContent).toContain('This scratch is hiding a good spot. Clear it.');
    render(null, host);
    host.remove();
    await mount({ kind: 'fallback', cells: [1], highlight: none, textKey: 'hint.fallback', reason: 'Too close to a dragon!' });
    expect(host.textContent).toContain('Too close to a dragon!');
  });

  it('Mark it for me and Got it call their handlers', async () => {
    const { onMark, onDismiss } = await mount(step('line'));
    const buttons = [...host.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Mark it for me', 'Got it']);
    await act(() => (buttons[0] as HTMLElement).click());
    await act(() => (buttons[1] as HTMLElement).click());
    expect(onMark).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('a chain hint says what it forces by the number on the board, and the line that runs out', async () => {
    await mount({
      kind: 'step', cells: [3], highlight: none, technique: 'chain', textKey: 'hint.chain.1', placement: false,
      why: { forcedShown: 1, forcedTotal: 1, deadEnd: { kind: 'col', index: 1 } },
    });
    expect(host.querySelector('[role=status]')?.textContent).toBe(
      'A dragon here would force a dragon at 1. Then column 2 has no place left, so this square is out.',
    );
  });

  it('a placement hint has no Mark it for me (the player places the dragon)', async () => {
    await mount(step('single', true));
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Got it']);
    expect(canMarkHint(step('single', true))).toBe(false);
    expect(canMarkHint(step('line'))).toBe(true);
    expect(canMarkHint({ kind: 'fixMark', cells: [1], highlight: none, textKey: 'hint.fixMark' })).toBe(true);
  });
});

describe('the hint panel for a screen reader', () => {
  it('adds where the hint points, hidden from the eye, only when it knows the board size', async () => {
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<HintPanel hint={step('single')} size={6} onMark={vi.fn()} onDismiss={vi.fn()} />, host));
    const hidden = host.querySelector('[role=status] .sr-only');
    expect(hidden?.textContent?.trim()).toBe('Squares: row 1, column 4; row 1, column 5.');
  });
});

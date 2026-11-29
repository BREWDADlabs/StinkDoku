import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlay } from '../../core/board';
import { levelPuzzle } from '../../core/levels';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { Coach, activeCoach, coachSkipped } from './Coach';

beforeEach(() => setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })));
afterEach(() => {
  setSharedAnimator(null);
  coachSkipped.value = false;
  document.body.innerHTML = '';
});

describe('Coach', () => {
  it('shows the line and Skip calls back', () => {
    const play = createPlay(levelPuzzle(1));
    const step = activeCoach(1, play, 'campaign')!;
    const onSkip = vi.fn();
    render(<Coach step={step} onSkip={onSkip} />, document.body);
    expect(document.body.textContent).toContain('Double-tap the outlined square');
    document.body.querySelector<HTMLButtonElement>('button')!.click();
    expect(onSkip).toHaveBeenCalled();
  });
  it('is off once skipped, outside the campaign, and past level 10', () => {
    const play = createPlay(levelPuzzle(1));
    expect(activeCoach(1, play, 'daily')).toBeNull();
    expect(activeCoach(4, createPlay(levelPuzzle(4)), 'campaign')?.kind).toBe('tip'); // levels 4 to 10 give a tip
    expect(activeCoach(11, createPlay(levelPuzzle(11)), 'campaign')).toBeNull();
    coachSkipped.value = true;
    expect(activeCoach(1, play, 'campaign')).toBeNull();
  });
});

describe('Played before?', () => {
  it('is only there when asked for, and opens the link-code sheet', async () => {
    const { setAccountServices } = await import('../accountServices');
    const { fakeServices } = await import('../settings/fakeServices');
    setAccountServices(fakeServices());
    const host = document.createElement('div');
    document.body.append(host);
    const step = activeCoach(1, createPlay(levelPuzzle(1)), 'campaign')!;
    render(<Coach step={step} onSkip={() => undefined} />, host);
    expect(host.textContent).not.toContain('Played before?');
    await act(() => render(<Coach step={step} onSkip={() => undefined} playedBefore />, host));
    const link = [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Played before?')) as HTMLButtonElement;
    await act(() => link.click());
    expect(document.body.textContent).toContain('Enter a link code');
    setAccountServices(null);
  });
});

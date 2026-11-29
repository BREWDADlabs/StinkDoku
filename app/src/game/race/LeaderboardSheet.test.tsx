import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toastMessage } from '../../brand/ui';
import { todayUTC } from '../../core/puzzle';
import type { Leaderboard } from '../../platform/apiTypes';
import type { RaceDeps } from './controller';
import { LeaderboardSheet } from './LeaderboardSheet';

let host: HTMLElement;
afterEach(() => {
  toastMessage.value = '';
  render(null, host);
  host.remove();
});

const boardOf = (nickname: string, scope = 'global'): Leaderboard => ({
  date: todayUTC(),
  scope,
  total: 1,
  entries: [{ rank: 1, nickname, elapsedMs: 60000, penaltyMs: 0, adjustedMs: 60000, hints: 0, mistakes: 0 }],
  me: null,
});

interface Call {
  date: string;
  scope: string;
  resolve: (b: Leaderboard) => void;
  reject: (e: unknown) => void;
}
const callAt = (calls: Call[], i: number): Call => {
  const call = calls[i];
  if (!call) throw new Error(`no leaderboard call ${i}`);
  return call;
};

/** A leaderboard call the test answers by hand, in any order. */
function handControlled() {
  const calls: Call[] = [];
  const leaderboard = vi.fn(
    (date: string, scope: 'global' | 'friends') =>
      new Promise<Leaderboard>((resolve, reject) => {
        calls.push({ date, scope, resolve, reject });
      }),
  );
  const deps = { leaderboard } as unknown as RaceDeps;
  return { calls, deps };
}

async function mount(deps: RaceDeps) {
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<LeaderboardSheet open deps={deps} onClose={() => undefined} />, host);
  });
}
const settle = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const press = (label: string): Promise<void> => act(() => button(label).click());

describe('leaderboard sheet', () => {
  it('ignores an older answer that arrives after the newer one', async () => {
    const { calls, deps } = handControlled();
    await mount(deps);
    await press('Friends');
    expect(calls.map((c) => c.scope)).toEqual(['global', 'friends']);
    // The friends board answers first, then the slow everyone board.
    callAt(calls, 1).resolve(boardOf('Friendly Puff 01', 'friends'));
    await settle();
    callAt(calls, 0).resolve(boardOf('Slow Global 99'));
    await settle();
    expect(document.body.textContent).toContain('Friendly Puff 01');
    expect(document.body.textContent).not.toContain('Slow Global 99');
  });

  it('ignores a failure of an older request', async () => {
    const { calls, deps } = handControlled();
    await mount(deps);
    await press('Friends');
    await press('Yesterday');
    expect(calls.map((c) => c.scope)).toEqual(['global', 'friends', 'friends']);
    callAt(calls, 2).resolve(boardOf('Yesterday Wing 07', 'friends'));
    await settle();
    // The older friends board for today fails late: it must not toast, switch the scope or fetch again.
    callAt(calls, 1).reject({ code: 'network' });
    await settle();
    expect(document.body.textContent).toContain('Yesterday Wing 07');
    expect(toastMessage.value).toBe('');
    expect(calls).toHaveLength(3);
    expect(button('Friends').getAttribute('aria-pressed')).toBe('true');
  });

  it('tells screen readers which day and which scope are chosen', async () => {
    const { calls, deps } = handControlled();
    await mount(deps);
    callAt(calls, 0).resolve(boardOf('Zippy Emberpuff 12'));
    await settle();
    expect(button('Today').getAttribute('aria-pressed')).toBe('true');
    expect(button('Yesterday').getAttribute('aria-pressed')).toBe('false');
    expect(button('Everyone').getAttribute('aria-pressed')).toBe('true');
    expect(button('Friends').getAttribute('aria-pressed')).toBe('false');
    const scopeGroup = button('Everyone').closest('[role="group"]');
    expect(scopeGroup?.getAttribute('aria-label')).toBe('Whose times');
    await press('Friends');
    await press('Yesterday');
    expect(button('Friends').getAttribute('aria-pressed')).toBe('true');
    expect(button('Everyone').getAttribute('aria-pressed')).toBe('false');
    expect(button('Yesterday').getAttribute('aria-pressed')).toBe('true');
    expect(button('Today').getAttribute('aria-pressed')).toBe('false');
  });
});

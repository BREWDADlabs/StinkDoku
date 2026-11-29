// What covers the board while a friend's challenge is being answered. With the sheet open it is a plain
// "Paused" cover with nothing to tap and no "Welcome back" wording; Not now, or an accept that fails, gives the
// board straight back. The real Welcome back cover is only for a game that returns from a match.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { en } from '../../brand/strings/en';
import { generate } from '../../core/puzzle';
import { defaultExtras, defaultSave } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { h2hState, idleState } from '../h2h/session';
import { flowBench, playTheMatch, refusal, type FlowBench } from '../live/flowKit';
import { invite } from '../live/inboxKit';
import { setInviteFlow } from '../live/liveBoot';
import { newDisk, openTab, see, setStack } from '../live/parkedKit';
import { setGameAudio } from '../services';
import { PlayScreen } from './Play';

const SOLO = generate(6, 77);
let host: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setGameAudio({ play: () => false, setEnabled: () => undefined, setVolume: () => undefined, unlock: () => undefined, loadManifest: async () => false, startMusic: async () => false, stopMusic: () => undefined, isEnabled: () => true, setMusicEnabled: () => undefined, setMusicVolume: () => undefined, isMusicEnabled: () => true, musicOutput: () => null });
});
afterEach(() => {
  render(null, host);
  host.remove();
  setInviteFlow(null);
  setSharedAnimator(null);
  setGameAudio(null);
  h2hState.value = idleState();
  vi.useRealTimers();
});

/** A level in play with marks and four seconds on the clock, drawn on the play screen, with the invitation flow. */
async function board(): Promise<FlowBench> {
  const disk = newDisk({ save: { ...defaultSave(), unlocked: 20 }, extras: { ...defaultExtras(), lessons: ['single', 'line', 'reach', 'set'] } });
  const tab = openTab(disk);
  tab.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
  for (const cell of [1, 2, 8, 9]) tab.store.tap(cell);
  vi.advanceTimersByTime(4000);
  setStack(tab.nav, ['home', 'levels', 'play']);
  const b = flowBench({ disk, tab });
  setInviteFlow(b.flow);
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store: tab.store, nav: tab.nav }}><PlayScreen /></GameCtx.Provider>, host));
  return b;
}
const arrive = (b: FlowBench): Promise<void> => act(() => void (b.inbox.invites.value = [invite('ABC234')]));
const welcome = (): HTMLButtonElement | null => host.querySelector('button.hold-cover');
const quiet = (): HTMLElement | null => host.querySelector('[data-cover="quiet"]');
const inert = (): boolean => host.querySelector('.board-wrap')?.hasAttribute('inert') ?? false;

describe('the cover while the invitation sheet is open', () => {
  it('is a plain paused cover: no "Welcome back", nothing to tap, the board and the clock stopped', async () => {
    const b = await board();
    await arrive(b);
    expect(b.flow.sheet.value).not.toBeNull();
    expect(quiet()?.textContent).toBe(en['park.paused']);
    expect(quiet()?.tagName).toBe('DIV');
    expect(welcome()).toBeNull();
    expect(host.textContent).not.toContain('Welcome back');
    expect(host.querySelector('.pause-cover:not([data-cover="quiet"])')).toBeNull();
    expect(inert()).toBe(true);
    await act(() => void vi.advanceTimersByTime(5000));
    expect(host.querySelector('.time')?.textContent).toBe('0:04');
  });

  it('Not now: the board is back with no extra tap, exactly as it was, and the clock runs', async () => {
    const b = await board();
    const before = see(b.tab);
    await arrive(b);
    await act(() => b.flow.decline(invite('ABC234')));
    expect(quiet()).toBeNull();
    expect(welcome()).toBeNull();
    expect(host.querySelector('.pause-cover')).toBeNull();
    expect(inert()).toBe(false);
    expect(host.querySelector('.toolbar')?.hasAttribute('inert')).toBe(false);
    expect(see(b.tab)).toEqual(before);
    await act(() => void vi.advanceTimersByTime(2000));
    expect(host.querySelector('.time')?.textContent).toBe('0:06');
  });

  it('a game that was paused shows its own pause cover again after Not now', async () => {
    const b = await board();
    await act(() => b.tab.store.pause());
    await arrive(b);
    expect(quiet()).not.toBeNull();
    await act(() => b.flow.decline(invite('ABC234')));
    expect(quiet()).toBeNull();
    expect(host.querySelector('.pause-cover')?.textContent).toBe(en['game.paused']);
    expect(b.tab.store.paused.value).toBe(true);
  });
});

describe('the cover after Join', () => {
  it('an accept that fails gives the board back with no cover to tap', async () => {
    const b = await board();
    const before = see(b.tab);
    b.fails.accept = refusal(410, 'expired');
    await arrive(b);
    await act(() => b.flow.join(invite('ABC234')));
    expect(b.said).toEqual(['That challenge ran out']);
    expect(welcome()).toBeNull();
    expect(quiet()).toBeNull();
    expect(inert()).toBe(false);
    expect(see(b.tab)).toEqual(before);
  });

  it('a game that returns from a match waits behind the real Welcome back cover', async () => {
    const b = await board();
    const before = see(b.tab);
    await arrive(b);
    await act(() => b.flow.join(invite('ABC234')));
    await act(async () => {
      playTheMatch(b.room(), 2);
      b.session.leave(true);
      await b.flow.settled();
    });
    expect(welcome()?.textContent).toBe('Welcome back, tap to carry on');
    expect(quiet()).toBeNull();
    await act(() => welcome()?.click());
    expect(welcome()).toBeNull();
    expect(see(b.tab)).toEqual(before);
  });
});

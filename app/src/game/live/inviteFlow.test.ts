// When the pop-up for a friend's challenge may open, and what "Not now" leaves behind.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import { h2hState, idleState } from '../h2h/session';
import { flowBench, type FlowBench } from './flowKit';
import { invite } from './inboxKit';
import { runningGame, see } from './parkedKit';

const SOLO = generate(6, 77);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => {
  h2hState.value = idleState();
  vi.useRealTimers();
});

/** A campaign level in play (marks, an undo step, a hint on screen, the clock running) on the play screen. */
const solo = (): FlowBench => flowBench(runningGame(SOLO, tick));

describe('a pausable solo game (campaign or daily)', () => {
  it('the sheet opens and the solo clock is held while it is open', () => {
    const b = solo();
    const before = see(b.tab);
    b.inbox.invites.value = [invite('ABC234')];
    expect(b.flow.sheet.value?.roomCode).toBe('ABC234');
    expect(b.tab.store.held.value).toBe(true);
    tick(5000);
    expect(b.tab.store.elapsedMs.value).toBe(before.elapsedMs);
    expect(b.tab.store.paused.value).toBe(false);
    expect(b.log).toEqual([]); // nothing is sent until the sheet is really on screen
  });

  it('Not now sends decline once and leaves the game exactly as it was, clock running', async () => {
    const b = solo();
    const before = see(b.tab);
    b.inbox.invites.value = [invite('ABC234')];
    tick(3000);
    await b.flow.decline(invite('ABC234'));
    expect(b.log).toEqual(['decline ABC234']);
    expect(b.flow.sheet.value).toBeNull();
    expect(b.inbox.invites.value).toEqual([]);
    expect(b.tab.store.held.value).toBe(false);
    expect(see(b.tab)).toEqual(before);
    expect(b.disk.parked).toBeNull();
    tick(1000);
    expect(b.tab.store.elapsedMs.value).toBe(before.elapsedMs + 1000);
  });

  it('a game that was paused is still paused after Not now', async () => {
    const b = solo();
    b.tab.store.pause();
    const before = see(b.tab);
    b.inbox.invites.value = [invite('ABC234')];
    await b.flow.decline(invite('ABC234'));
    expect(see(b.tab)).toEqual(before);
    expect(b.tab.store.paused.value).toBe(true);
    tick(2000);
    expect(b.tab.store.elapsedMs.value).toBe(before.elapsedMs);
  });

  it('the daily practice behaves the same', async () => {
    const b = flowBench();
    b.tab.store.startPlay({ mode: 'daily', puzzle: SOLO, date: '2026-11-18' });
    b.tab.nav.push('play');
    tick(2000);
    const before = see(b.tab);
    b.inbox.invites.value = [invite('ABC234')];
    expect(b.flow.sheet.value).not.toBeNull();
    tick(2000);
    expect(b.tab.store.elapsedMs.value).toBe(before.elapsedMs);
    await b.flow.decline(invite('ABC234'));
    expect(see(b.tab)).toEqual(before);
  });
});

describe('any screen that is not a board', () => {
  it('the sheet opens on Home with no game at all, and Not now declines', async () => {
    const b = flowBench();
    b.inbox.invites.value = [invite('ABC234')];
    expect(b.flow.sheet.value?.fromNickname).toBe('Zippy');
    expect(b.tab.store.held.value).toBe(false);
    await b.flow.decline(invite('ABC234'));
    expect(b.log).toEqual(['decline ABC234']);
    expect(b.tab.nav.stack.value).toEqual(['home']);
  });

  it('shown is sent once for an invitation, however often the sheet reports it', () => {
    const b = flowBench();
    b.inbox.invites.value = [invite('ABC234')];
    b.flow.shown('ABC234');
    b.flow.shown('ABC234');
    expect(b.log).toEqual(['shown ABC234']);
  });

  it('one sheet at a time: the next invitation waits for the answer to the first', async () => {
    const b = flowBench();
    b.inbox.invites.value = [invite('ABC234'), invite('DEF567', 'Momo')];
    expect(b.flow.sheet.value?.roomCode).toBe('ABC234');
    await b.flow.decline(invite('ABC234'));
    expect(b.flow.sheet.value?.roomCode).toBe('DEF567');
  });

  it('an invitation that already ran out is not shown', () => {
    const b = flowBench();
    b.inbox.invites.value = [invite('ABC234', 'Zippy', { expiresAt: Date.now() - 1 })];
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual([]);
  });

  it('the sheet closes by itself when the invitation goes away, and the hold is released', () => {
    const b = solo();
    const before = see(b.tab);
    b.inbox.invites.value = [invite('ABC234')];
    b.inbox.remove('ABC234'); // canceled by the challenger, or accepted on another device
    expect(b.flow.sheet.value).toBeNull();
    expect(b.tab.store.held.value).toBe(false);
    expect(see(b.tab)).toEqual(before);
    expect(b.log).toEqual([]);
  });

  it('nothing is shown or sent while the app is in the background', () => {
    const b = flowBench();
    b.inbox.foreground.value = false;
    b.inbox.invites.value = [invite('ABC234')];
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual([]);
    b.inbox.foreground.value = true;
    expect(b.flow.sheet.value?.roomCode).toBe('ABC234');
  });
});

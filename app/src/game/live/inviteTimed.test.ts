// A Daily Race and a head-to-head match are never interrupted by a friend's challenge. No sheet, one defer,
// and the clock does not notice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import { h2hState, idleState } from '../h2h/session';
import { MATCH, seat } from '../h2h/sessionKit';
import type { RaceInfo } from '../store/types';
import { flowBench, type FlowBench } from './flowKit';
import { invite } from './inboxKit';

const PUZZLE = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => {
  h2hState.value = idleState();
  vi.useRealTimers();
});

const raceInfo = (): RaceInfo => ({ date: '2026-11-18', startedAt: Date.now(), serverOffset: 0, token: 'tok', mistakes: 0, log: [], logOk: true });

/** The clock must move by exactly 250 ms on every tick: no gap, no jump. */
function expectClockRuns(b: FlowBench, steps: number): void {
  for (let i = 0; i < steps; i += 1) {
    const at = b.tab.store.elapsedMs.value;
    tick(250);
    expect(b.tab.store.elapsedMs.value).toBe(at + 250);
  }
}

function spies(b: FlowBench) {
  return { pause: vi.spyOn(b.tab.store, 'pause'), hold: vi.spyOn(b.tab.store, 'hold'), capture: vi.spyOn(b.tab.store, 'capture') };
}

describe('a Daily Race', () => {
  it('no sheet, defer once, and the race clock advances continuously with paused untouched', () => {
    const b = flowBench();
    b.tab.store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-18' });
    b.tab.store.setRace(raceInfo());
    b.tab.nav.push('play');
    const { pause, hold, capture } = spies(b);
    expectClockRuns(b, 4);
    b.inbox.invites.value = [invite('ABC234')];
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual(['defer ABC234']);
    expectClockRuns(b, 8);
    b.tab.store.tap(3); // the board changes, the inbox is rebuilt: still one defer
    b.inbox.invites.value = [invite('ABC234', 'Zippy', { state: 'deferred' })];
    expectClockRuns(b, 4);
    expect(b.log).toEqual(['defer ABC234']);
    expect(b.tab.store.paused.value).toBe(false);
    expect(b.tab.store.held.value).toBe(false);
    expect(pause).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(b.disk.parked).toBeNull();
    expect(b.inbox.invites.value).toHaveLength(1); // it stays in the inbox
  });

  it('the sheet appears when the race is over, if the invitation is still open', () => {
    const b = flowBench();
    b.tab.store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-18' });
    b.tab.store.setRace(raceInfo());
    b.tab.nav.push('play');
    b.inbox.invites.value = [invite('ABC234')];
    b.tab.store.patchPlay((p) => ({ ...p, done: true }));
    expect(b.flow.sheet.value).toBeNull(); // the result is still to come
    b.tab.store.setRace(null); // the result was closed
    b.tab.nav.reset('daily');
    expect(b.flow.sheet.value?.roomCode).toBe('ABC234');
    expect(b.log).toEqual(['defer ABC234']);
  });

  it('no sheet after the race when the challenger called it off meanwhile', () => {
    const b = flowBench();
    b.tab.store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-18' });
    b.tab.store.setRace(raceInfo());
    b.inbox.invites.value = [invite('ABC234')];
    b.inbox.remove('ABC234');
    b.tab.store.setRace(null);
    b.tab.nav.reset('daily');
    expect(b.flow.sheet.value).toBeNull();
  });

  it('a race left running behind another screen is still a race: no sheet on Home either', () => {
    const b = flowBench();
    b.tab.store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-18' });
    b.tab.store.setRace(raceInfo());
    b.tab.nav.reset('home');
    b.inbox.invites.value = [invite('ABC234')];
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual(['defer ABC234']);
  });
});

/** A room-code match with both players seated and its countdown running. */
async function inCountdown(): Promise<FlowBench> {
  const b = flowBench();
  await b.session.join('ABC234');
  b.room().serve({ type: 'welcome', you: { slot: 1 }, players: [seat(1, 'Me'), seat(2, 'Zippy')] });
  b.room().serve({ type: 'countdown', n: 6, regions: MATCH.regions });
  return b;
}

describe('a head-to-head match', () => {
  it('countdown: no sheet and one defer', async () => {
    const b = await inCountdown();
    const { pause, hold } = spies(b);
    b.inbox.invites.value = [invite('DEF567', 'Momo')];
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual(['defer DEF567']);
    b.room().serve({ type: 'start', startedAt: 1 });
    expect(h2hState.value.phase).toBe('playing');
    expectClockRuns(b, 4);
    expect(b.log).toEqual(['defer DEF567']);
    expect(pause).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
  });

  it('playing: the match clock advances continuously and paused never changes when an invitation arrives', async () => {
    const b = await inCountdown();
    b.room().serve({ type: 'start', startedAt: 1 });
    const { pause, hold, capture } = spies(b);
    expectClockRuns(b, 4);
    b.inbox.invites.value = [invite('DEF567', 'Momo')];
    expectClockRuns(b, 8);
    b.inbox.invites.value = [invite('DEF567', 'Momo'), invite('GHJ234', 'Puffy')];
    expectClockRuns(b, 4);
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual(['defer DEF567', 'defer GHJ234']);
    expect(b.tab.store.paused.value).toBe(false);
    expect(b.tab.store.held.value).toBe(false);
    expect(pause).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(b.tab.store.mode.value).toBe('h2h');
  });

});

describe('after a head-to-head match, and around it', () => {
  it('the sheet waits for the result to be closed, then appears', async () => {
    const b = await inCountdown();
    b.room().serve({ type: 'start', startedAt: 1 });
    b.inbox.invites.value = [invite('DEF567', 'Momo')];
    b.room().serve({ type: 'game_over', winner: 1, reason: 'solved' });
    expect(b.flow.sheet.value).toBeNull(); // the result sheet is on screen
    b.session.leave(true);
    b.tab.nav.reset('home');
    await b.flow.settled();
    expect(b.flow.sheet.value?.roomCode).toBe('DEF567');
    expect(b.log.filter((l) => l.startsWith('defer'))).toEqual(['defer DEF567']);
  });

  it('a lobby is not a match: nothing is deferred there, and the sheet waits until the player has left it', async () => {
    const b = flowBench();
    await b.session.join('ABC234');
    b.room().serve({ type: 'welcome', you: { slot: 1 }, players: [seat(1, 'Me')] });
    b.inbox.invites.value = [invite('DEF567', 'Momo')];
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual([]);
    b.session.leave(true);
    await b.flow.settled();
    expect(b.flow.sheet.value?.roomCode).toBe('DEF567');
  });
});

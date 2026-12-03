// A Join or a challenge is answered by the network. A player who has left the screen in the meantime is not
// pulled onto the match screen when the answer arrives: the room is left and the parked game goes back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import { h2hState, idleState } from '../h2h/session';
import { flowBench, type FlowBench } from './flowKit';
import { invite } from './inboxKit';
import { runningGame } from './parkedKit';

const SOLO = generate(6, 77);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);
const later = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => {
  h2hState.value = idleState();
  vi.useRealTimers();
});

/** A slow answer: the returned function lets it through. */
function hold(b: FlowBench, route: 'accept' | 'challenge'): () => void {
  let open!: () => void;
  b.slow[route] = new Promise<void>((resolve) => (open = resolve));
  return open;
}

describe('Join, and the player leaves before the answer', () => {
  it('does not open the match screen; the room is left and the game is put back', async () => {
    const b = flowBench(runningGame(SOLO, tick));
    const answer = hold(b, 'accept');
    b.inbox.invites.value = [invite('ABC234')];
    const joining = b.flow.join(invite('ABC234'));
    await later();
    b.tab.nav.reset('home'); // Back, the edge swipe or the Home button while it waits
    answer();
    await joining;
    await b.flow.settled();
    expect(b.tab.nav.stack.value).not.toContain('h2h');
    expect(h2hState.value.phase).toBe('idle');
    expect(b.log).toContain('restore');
  });

  it('a player who stays is taken to the match screen as before', async () => {
    const b = flowBench(runningGame(SOLO, tick));
    const answer = hold(b, 'accept');
    b.inbox.invites.value = [invite('ABC234')];
    const joining = b.flow.join(invite('ABC234'));
    await later();
    answer();
    await joining;
    expect(b.tab.nav.current.value).toBe('h2h');
    expect(h2hState.value.phase).toBe('waiting');
  });
});

describe('a challenge from Friends, and the player leaves before the answer', () => {
  it('does not open the match screen; the challenge is called off and the game is put back', async () => {
    const b = flowBench();
    b.tab.nav.push('friends');
    const answer = hold(b, 'challenge');
    const sending = b.flow.challenge({ id: 'f1', nickname: 'Zippy' });
    await later();
    b.tab.nav.reset('home');
    answer();
    expect(await sending).toBe(false);
    await b.flow.settled();
    expect(b.tab.nav.stack.value).not.toContain('h2h');
    expect(h2hState.value.phase).toBe('idle');
    expect(b.log).toContain('cancel NEW234');
    expect(b.inbox.outgoing.value).toBeNull();
  });

  it('a player who stays is taken to the waiting screen as before', async () => {
    const b = flowBench();
    b.tab.nav.push('friends');
    const answer = hold(b, 'challenge');
    const sending = b.flow.challenge({ id: 'f1', nickname: 'Zippy' });
    await later();
    answer();
    expect(await sending).toBe(true);
    expect(b.tab.nav.current.value).toBe('h2h');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_FAILURES_PER_HOUR } from '../../platform/liveClient';
import { inboxBench, invite, outgoing, type InboxBench } from './inboxKit';

let b: InboxBench;
const tick = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  b = inboxBench();
});
afterEach(() => {
  b.inbox.dispose();
  vi.useRealTimers();
});

async function connected(): Promise<void> {
  b.inbox.start();
  await tick(0);
  b.live.last().accept();
  b.live.last().hello();
}

/** The socket is refused from now on, however often it is tried. */
function refuseAll(): void {
  b.live.answer = { throws: { code: 'http_503', status: 503 } };
}

describe('fallback polling needs an open screen and a socket that is down', () => {
  it('never polls while the socket is up, whatever screen is open', async () => {
    await connected();
    const stop = b.inbox.watch('friends');
    await tick(600_000);
    expect(b.asked).toEqual({ challenges: 0, friends: 0 });
    stop();
  });

  it('never polls with no screen asking, however long the socket is down', async () => {
    refuseAll();
    b.inbox.start();
    await tick(3_600_000);
    expect(b.asked).toEqual({ challenges: 0, friends: 0 });
  });

  it('polls at 30 s, then 60 s, then every 120 s', async () => {
    refuseAll();
    b.inbox.start();
    const stop = b.inbox.watch('friends');
    const at: number[] = [];
    for (let s = 10; s <= 460; s += 10) {
      const before = b.asked.challenges;
      await tick(10_000);
      if (b.asked.challenges > before) at.push(s);
    }
    expect(at).toEqual([30, 90, 210, 330, 450]);
    expect(b.asked.friends).toBe(5);
    stop();
  });

  it('the waiting screen of a challenger asks only for the challenges', async () => {
    refuseAll();
    b.inbox.start();
    const stop = b.inbox.watch('challenge');
    await tick(100_000);
    expect(b.asked).toEqual({ challenges: 2, friends: 0 });
    stop();
  });

});

describe('fallback polling stops by itself', () => {
  it('stops when the screen closes, and starts from 30 s again for the next one', async () => {
    refuseAll();
    b.inbox.start();
    const stop = b.inbox.watch('friends');
    await tick(100_000);
    stop();
    const asked = b.asked.challenges;
    await tick(600_000);
    expect(b.asked.challenges).toBe(asked);
    const again = b.inbox.watch('friends');
    await tick(29_999);
    expect(b.asked.challenges).toBe(asked);
    await tick(1);
    expect(b.asked.challenges).toBe(asked + 1);
    again();
  });

  it('stops as soon as the socket is back', async () => {
    await connected();
    const stop = b.inbox.watch('friends');
    b.live.last().drop(1006);
    await tick(1000); // the retry
    b.live.last().accept();
    b.live.last().hello();
    await tick(600_000);
    expect(b.asked).toEqual({ challenges: 0, friends: 0 });
    stop();
  });

  it('what a poll brings back replaces the lists, as a hello would', async () => {
    refuseAll();
    b.inbox.start();
    const stop = b.inbox.watch('friends');
    b.lists.challenges = { challenges: [invite('AAA222')], outgoing: [outgoing('BBB333', { status: 'declined' })] };
    b.lists.friends = { friendCode: 'ABC234', pendingChallenges: 1, friends: [{ id: 'f1', nickname: 'Zippy', state: 'online' }, { id: 'f2', nickname: 'Momo', state: null }, { id: 'f3', nickname: 'Old server' }] };
    await tick(30_000);
    expect(b.inbox.invites.value.map((i) => i.roomCode)).toEqual(['AAA222']);
    expect(b.inbox.outgoing.value?.status).toBe('declined');
    expect(b.inbox.friends.value).toEqual({ f1: 'online', f2: null, f3: null });
    stop();
  });
});

describe('the failure behaviours owed by the resource budget', () => {
  it('a refused socket: the client gives up after 20 failures and an open screen keeps polling', async () => {
    b.inbox.start();
    await tick(0);
    for (let i = 0; i < MAX_FAILURES_PER_HOUR - 1; i += 1) {
      b.live.last().drop(1006);
      b.live.online(); // try again at once
      await tick(0);
    }
    b.live.last().drop(1006);
    expect(b.inbox.status.value).toBe('stopped');
    expect(vi.getTimerCount()).toBe(0);
    const stop = b.inbox.watch('friends');
    await tick(90_000);
    expect(b.asked).toEqual({ challenges: 2, friends: 2 });
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('LIVE_MODE poll: no socket at all, and the open screen polls', async () => {
    b.live.answer = { mode: 'poll' };
    b.inbox.start();
    const stop = b.inbox.watch('friends');
    await tick(90_000);
    expect(b.live.sockets).toHaveLength(0);
    expect(b.inbox.status.value).toBe('poll');
    expect(b.asked).toEqual({ challenges: 2, friends: 2 });
    stop();
  });

  it('LIVE_MODE off: no socket and no polling, even with the Friends screen open', async () => {
    b.live.answer = { mode: 'off' };
    b.inbox.start();
    const stop = b.inbox.watch('friends');
    await tick(3_600_000);
    expect(b.live.sockets).toHaveLength(0);
    expect(b.inbox.status.value).toBe('off');
    expect(b.asked).toEqual({ challenges: 0, friends: 0 });
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });
});

describe('nothing runs in the background', () => {
  it('polling stops when the app goes away: no timer, no request; it starts again when the app is back', async () => {
    b.live.answer = { mode: 'poll' };
    b.inbox.start();
    const stop = b.inbox.watch('friends');
    await tick(30_000);
    expect(b.asked.challenges).toBe(1);
    b.live.pause();
    expect(b.inbox.foreground.value).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await tick(3_600_000);
    expect(b.asked).toEqual({ challenges: 1, friends: 1 });
    expect(b.live.tickets).toBe(1);
    b.live.resume();
    await tick(30_000);
    expect(b.asked.challenges).toBe(2);
    stop();
  });

  it('with the socket open and the Friends screen up, a long background leaves no timer and sends nothing', async () => {
    await connected();
    const stop = b.inbox.watch('friends');
    b.live.pause();
    await tick(20_000);
    expect(vi.getTimerCount()).toBe(0);
    const sent = b.live.sockets.flatMap((s) => s.sent).length;
    await tick(3_600_000);
    expect(b.live.sockets.flatMap((s) => s.sent)).toHaveLength(sent);
    expect(b.live.tickets).toBe(1);
    expect(b.asked).toEqual({ challenges: 0, friends: 0 });
    stop();
  });
});

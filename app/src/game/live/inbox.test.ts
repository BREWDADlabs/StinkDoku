import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

async function connected(hello: Record<string, unknown> = {}): Promise<void> {
  b.inbox.start();
  await tick(0);
  b.live.last().accept();
  b.live.last().hello(hello);
}

describe('the inbox is rebuilt from hello', () => {
  it('takes the invitations, my own challenge and the friend states from the first frame', async () => {
    await connected({ invites: [invite('AAA222')], outgoing: [outgoing('BBB333', { status: 'shown' })], friends: [{ id: 'f1', state: 'online' }, { id: 'f2', state: 'match' }] });
    expect(b.inbox.invites.value.map((i) => i.roomCode)).toEqual(['AAA222']);
    expect(b.inbox.outgoing.value).toMatchObject({ roomCode: 'BBB333', status: 'shown' });
    expect(b.inbox.friends.value).toEqual({ f1: 'online', f2: 'match' });
    expect(b.inbox.status.value).toBe('open');
  });

  it('after every reconnect the new hello replaces everything, so nothing stale survives', async () => {
    await connected({ invites: [invite('AAA222'), invite('CCC444', 'Momo')], outgoing: [outgoing('BBB333')], friends: [{ id: 'f1', state: 'online' }] });
    b.live.last().drop(1006);
    await tick(1000);
    b.live.last().accept();
    b.live.last().hello({ invites: [invite('CCC444', 'Momo')], outgoing: [], friends: [{ id: 'f2', state: 'online' }] });
    expect(b.inbox.invites.value.map((i) => i.roomCode)).toEqual(['CCC444']);
    expect(b.inbox.outgoing.value).toBeNull();
    expect(b.inbox.friends.value).toEqual({ f2: 'online' });
    b.live.last().drop(1006);
    await tick(2000);
    b.live.last().accept();
    b.live.last().hello();
    expect(b.inbox.invites.value).toEqual([]);
    expect(b.inbox.friends.value).toEqual({});
  });

  it('a hello with missing or broken lists empties the inbox instead of throwing', async () => {
    await connected({ invites: [invite('AAA222')] });
    b.live.last().serve({ type: 'hello', renewS: 180, invites: 'nope', friends: [null, { id: 7 }] });
    expect(b.inbox.invites.value).toEqual([]);
    expect(b.inbox.friends.value).toEqual({});
  });
});

describe('events between two hellos', () => {
  it('an invite arrives once, even when it is pushed twice', async () => {
    await connected();
    b.live.last().serve({ type: 'invite', invite: invite('AAA222') });
    b.live.last().serve({ type: 'invite', invite: invite('AAA222') });
    b.live.last().serve({ type: 'invite', invite: invite('CCC444', 'Momo') });
    expect(b.inbox.invites.value.map((i) => i.roomCode)).toEqual(['AAA222', 'CCC444']);
  });

  it('invite_gone removes it: canceled by the challenger, or accepted on another device of mine', async () => {
    await connected({ invites: [invite('AAA222'), invite('CCC444', 'Momo')] });
    b.live.last().serve({ type: 'invite_gone', roomCode: 'AAA222', state: 'canceled' });
    expect(b.inbox.invites.value.map((i) => i.roomCode)).toEqual(['CCC444']);
    b.live.last().serve({ type: 'invite_gone', roomCode: 'CCC444', state: 'accepted' });
    expect(b.inbox.invites.value).toEqual([]);
  });

  it('invite_status changes the status of my own challenge, and of no other room', async () => {
    await connected({ outgoing: [outgoing('BBB333')] });
    for (const status of ['shown', 'deferred', 'declined', 'accepted'] as const) {
      b.live.last().serve({ type: 'invite_status', roomCode: 'BBB333', status });
      expect(b.inbox.outgoing.value?.status).toBe(status);
    }
    b.live.last().serve({ type: 'invite_status', roomCode: 'ZZZ999', status: 'sent' });
    b.live.last().serve({ type: 'invite_status', roomCode: 'BBB333', status: 'made-up' });
    expect(b.inbox.outgoing.value?.status).toBe('accepted');
  });

  it('friend events set and clear one friend at a time', async () => {
    await connected({ friends: [{ id: 'f1', state: 'online' }] });
    b.live.last().serve({ type: 'friend', id: 'f2', state: 'match' });
    b.live.last().serve({ type: 'friend', id: 'f1', state: null });
    expect(b.inbox.friends.value).toEqual({ f1: null, f2: 'match' });
  });

  it('the game removes an invitation it has answered, and can note the challenge it just sent', async () => {
    await connected({ invites: [invite('AAA222')] });
    b.inbox.remove('AAA222');
    expect(b.inbox.invites.value).toEqual([]);
    b.inbox.setOutgoing({ ...outgoing('BBB333'), away: true });
    expect(b.inbox.outgoing.value).toMatchObject({ roomCode: 'BBB333', status: 'sent', away: true });
  });

  it('a hello keeps what only this device knows about my challenge, and one without it marks it run out', async () => {
    await connected();
    b.inbox.setOutgoing({ ...outgoing('BBB333'), away: true });
    b.live.last().hello({ outgoing: [outgoing('BBB333', { status: 'shown', expiresAt: 777 })] });
    expect(b.inbox.outgoing.value).toMatchObject({ status: 'shown', expiresAt: 777, away: true });
    b.inbox.setOutgoing(outgoing('DDD555'));
    b.live.last().hello({ outgoing: [] });
    expect(b.inbox.outgoing.value?.roomCode).toBe('DDD555');
    expect(b.inbox.outgoing.value?.expiresAt).toBeLessThanOrEqual(Date.now());
  });
});

describe('no credential, no connection', () => {
  it('start does nothing for a player with no device credential', async () => {
    b.live.creds = false;
    b.inbox.start();
    const stop = b.inbox.watch('friends');
    await tick(600_000);
    expect(b.live.tickets).toBe(0);
    expect(b.live.sockets).toHaveLength(0);
    expect(b.asked).toEqual({ challenges: 0, friends: 0 });
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it('a screen that opens once the credential exists starts the socket', async () => {
    b.live.creds = false;
    b.inbox.start();
    b.live.creds = true;
    const stop = b.inbox.watch('friends');
    await tick(0);
    expect(b.live.tickets).toBe(1);
    expect(b.live.sockets).toHaveLength(1);
    stop();
  });
});

describe('a screen that loaded the lists itself', () => {
  const LIST = { friendCode: 'ABC234', pendingChallenges: 0, friends: [{ id: 'f1', nickname: 'Zippy', state: 'online' as const }, { id: 'f2', nickname: 'Momo', state: null }] };

  it('sync takes the invitations and every friend state from the load, like a poll does', async () => {
    await connected({ invites: [invite('AAA222')], friends: [{ id: 'f9', state: 'match' }] });
    b.inbox.sync({ challenges: { challenges: [invite('BBB333', 'Momo')] }, friends: LIST }, b.inbox.mark());
    expect(b.inbox.invites.value.map((i) => i.roomCode)).toEqual(['BBB333']);
    expect(b.inbox.friends.value).toEqual({ f1: 'online', f2: null });
    expect(b.asked).toEqual({ challenges: 0, friends: 0 }); // the inbox asked for nothing itself
  });

  it('an event that arrived while the load was on its way is newer than the load, and stays', async () => {
    await connected({ invites: [], friends: [] });
    const mark = b.inbox.mark();
    b.live.last().serve({ type: 'friend', id: 'f2', state: 'online' });
    b.live.last().serve({ type: 'invite', invite: invite('CCC444') });
    b.inbox.sync({ challenges: { challenges: [] }, friends: LIST }, mark);
    expect(b.inbox.friends.value).toEqual({ f1: 'online', f2: 'online' });
    expect(b.inbox.invites.value.map((i) => i.roomCode)).toEqual(['CCC444']);
  });

  it('with live features switched off nothing is taken', async () => {
    b.live.answer = { mode: 'off' };
    b.inbox.start();
    await tick(0);
    expect(b.inbox.status.value).toBe('off');
    b.inbox.sync({ challenges: { challenges: [invite('BBB333')] }, friends: LIST }, b.inbox.mark());
    expect(b.inbox.invites.value).toEqual([]);
    expect(b.inbox.friends.value).toEqual({});
  });
});

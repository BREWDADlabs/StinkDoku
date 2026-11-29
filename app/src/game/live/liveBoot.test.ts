import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveClient } from '../../platform/liveClient';
import { fakeLive, type FakeLive } from '../../platform/liveKit';
import type { InboxDeps } from './inbox';
import { inbox, inboxOrNull, setInbox, startLive } from './liveBoot';

let live: FakeLive;
const deps = (): InboxDeps => ({
  connect: (handlers) => createLiveClient(live.deps, handlers),
  hasCreds: () => live.creds,
  challenges: async () => ({ challenges: [] }),
  friends: async () => ({ friendCode: 'ABC234', friends: [], pendingChallenges: 0 }),
  onPause: live.deps.onPause,
  onResume: live.deps.onResume,
});

beforeEach(() => {
  vi.useFakeTimers();
  live = fakeLive();
});
afterEach(() => {
  setInbox(null);
  vi.useRealTimers();
});

describe('the live inbox at boot', () => {
  it('a device with a credential gets its socket', async () => {
    const box = startLive(deps());
    await vi.advanceTimersByTimeAsync(0);
    expect(inbox()).toBe(box);
    expect(live.tickets).toBe(1);
    expect(live.sockets).toHaveLength(1);
  });

  it('a device with no credential gets an inbox to read, and no ticket, socket or timer', async () => {
    live.creds = false;
    const box = startLive(deps());
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(inbox()).toBe(box);
    expect(box.status.value).toBe('idle');
    expect(live.tickets).toBe(0);
    expect(live.sockets).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('replacing the inbox closes the old socket', async () => {
    startLive(deps());
    await vi.advanceTimersByTimeAsync(0);
    live.last().accept();
    setInbox(null);
    expect(live.last().closedWith).toBe(1000);
    expect(inboxOrNull()).toBeNull();
    expect(() => inbox()).toThrow();
  });
});

// Two tabs (web only): the parked key is one slot owned by one tab. With navigator.locks the owner holds the
// lock `sd-parked`; without it, the tab id and a 30-second heartbeat in the snapshot decide. Both paths must behave the same.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import { openTab, parkedOn, playMatch, runningGame, see, type Disk, type Tab } from './parkedKit';
import { HEARTBEAT_MS, OWN_LOCK_WAIT_MS, OWNER_STALE_MS, PARKED_LOCK } from './parkedOwner';

const SOLO = generate(6, 77);
const OTHER = generate(5, 5);
const MATCH = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);
/** Moves the clock and lets the heartbeat's own reads and writes finish. */
const wait = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

/** Tab A with a parked game and a match in progress, and tab B with its own game, on the same device. */
async function twoTabs(locks: boolean): Promise<{ disk: Disk; a: Tab; b: Tab; text: string; before: ReturnType<typeof see> }> {
  const { disk, tab: a } = runningGame(SOLO, tick, locks ? { tabId: 'tab-a' } : { tabId: 'tab-a', locks: null });
  const before = see(a);
  expect((await a.parking.park({ roomCode: 'ABC234' })).ok).toBe(true);
  playMatch(a, MATCH, tick);
  const b = openTab(disk, locks ? { tabId: 'tab-b' } : { tabId: 'tab-b', locks: null });
  b.store.startPlay({ mode: 'campaign', puzzle: OTHER, level: 3 });
  b.store.tap(2);
  return { disk, a, b, text: disk.parked as string, before };
}

/** The heartbeat rewrites the snapshot with a newer time; everything else in it must stay as it was. */
const withoutBeat = (text: string): unknown => ({ ...(JSON.parse(text) as object), heartbeatAt: 0 });

describe.each([
  ['with navigator.locks', true],
  ['without navigator.locks (tab id and heartbeat)', false],
])('two tabs, %s', (_name, locks) => {
  it('the second tab neither restores nor overwrites while the owner is in its match', async () => {
    const { disk, a, b, text } = await twoTabs(locks);
    if (locks) expect(disk.locks.held(PARKED_LOCK)).toBe(true);
    await wait(10 * 60_000); // a long match: the owner stays the owner
    const mine = see(b);
    expect(await b.parking.restore()).toEqual({ status: 'other-tab' });
    expect(await b.parking.park()).toEqual({ ok: false, reason: 'other-tab' });
    expect(see(b)).toEqual(mine);
    expect(b.store.held.peek()).toBe(false);
    expect(withoutBeat(disk.parked as string)).toEqual(withoutBeat(text));
    expect(b.errors).toEqual([]);
    expect(a.errors).toEqual([]);
  });

  it('the owner restores its own game, and then the slot is free for the other tab', async () => {
    const { disk, a, b, before } = await twoTabs(locks);
    await wait(5 * 60_000);
    expect((await a.parking.restore()).status).toBe('restored');
    expect(see(a)).toEqual(before);
    expect(disk.parked).toBeNull();
    expect(disk.locks.held(PARKED_LOCK)).toBe(false);
    expect((await b.parking.park()).ok).toBe(true);
    expect(parkedOn(disk).play?.puzzle.n).toBe(5);
  });

  it('an orphan (the owner tab was closed) is restored by the next tab to boot', async () => {
    const { disk, a, before } = await twoTabs(locks);
    a.store.dispose();
    a.parking.dispose(); // closing a tab frees its lock and stops its heartbeat
    await wait(OWNER_STALE_MS + 1000);
    const c = openTab(disk, locks ? {} : { tabId: 'tab-c', locks: null });
    expect((await c.parking.restore()).status).toBe('restored');
    expect(see(c)).toEqual(before);
    expect(disk.parked).toBeNull();
  });

  it('an orphan is not overwritten by a park in a tab that has its own game', async () => {
    const { disk, a, b, text } = await twoTabs(locks);
    a.store.dispose();
    a.parking.dispose();
    await wait(OWNER_STALE_MS + 1000);
    expect(await b.parking.park()).toEqual({ ok: false, reason: 'occupied' });
    expect(disk.parked).toBe(text);
    expect(disk.locks.held(PARKED_LOCK)).toBe(false);
  });
});

describe('the path without navigator.locks', () => {
  it('the owner refreshes the heartbeat every 30 seconds, and nothing else in the snapshot changes', async () => {
    const { disk, text } = await twoTabs(false);
    const at = parkedOn(disk).heartbeatAt;
    await wait(HEARTBEAT_MS);
    expect(parkedOn(disk).heartbeatAt).toBe(at + HEARTBEAT_MS);
    await wait(3 * HEARTBEAT_MS);
    expect(parkedOn(disk).heartbeatAt).toBe(at + 4 * HEARTBEAT_MS);
    expect(withoutBeat(disk.parked as string)).toEqual(withoutBeat(text));
  });

  it('a closed owner is still treated as alive until its heartbeat is stale', async () => {
    const { disk, a, text } = await twoTabs(false);
    a.store.dispose();
    a.parking.dispose();
    await wait(OWNER_STALE_MS - 5000);
    const c = openTab(disk, { tabId: 'tab-c', locks: null });
    expect(await c.parking.restore()).toEqual({ status: 'other-tab' });
    expect(disk.parked).toBe(text);
  });

  it('the same tab after a reload (same tab id) restores at once', async () => {
    const { disk, a, before } = await twoTabs(false);
    a.store.dispose();
    a.parking.dispose();
    const reloaded = openTab(disk, { tabId: 'tab-a', locks: null });
    expect((await reloaded.parking.restore()).status).toBe('restored');
    expect(see(reloaded)).toEqual(before);
  });

  it('with locks, the heartbeat is not written at all', async () => {
    const { disk, text } = await twoTabs(true);
    await wait(10 * HEARTBEAT_MS);
    expect(disk.parked).toBe(text);
  });
});

describe('a reload during the match, with navigator.locks', () => {
  it('the new page waits a moment for the lock its own old page still holds, then restores', async () => {
    const { disk, a, before } = await twoTabs(true);
    setTimeout(() => a.parking.dispose(), 400); // the old page is torn down a little after the new one starts
    const reloaded = openTab(disk, { tabId: 'tab-a' });
    const result = reloaded.parking.restore();
    await wait(700);
    expect((await result).status).toBe('restored');
    expect(see(reloaded)).toEqual(before);
    expect(disk.parked).toBeNull();
  });

  it('gives up after a short wait when the lock stays taken (a duplicated tab), touching nothing', async () => {
    const { disk, text } = await twoTabs(true);
    const twin = openTab(disk, { tabId: 'tab-a' });
    const result = twin.parking.restore();
    await wait(OWN_LOCK_WAIT_MS + 200);
    expect(await result).toEqual({ status: 'other-tab' });
    expect(disk.parked).toBe(text);
  });
});

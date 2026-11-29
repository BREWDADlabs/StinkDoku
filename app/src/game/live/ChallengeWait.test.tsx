// What the challenger sees while waiting (docs/FRIENDS_PROTOCOL.md section 8), each line from the event that causes it.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccountServices, type AccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { h2hState, idleState, type H2hState } from '../h2h/session';
import { seat } from '../h2h/sessionKit';
import { createNav } from '../nav';
import { H2hScreen } from '../screens/H2h';
import { fakeServices } from '../settings/fakeServices';
import { fakeInbox } from './flowKit';
import { inboxBench, outgoing, type InboxBench } from './inboxKit';
import { setInbox } from './liveBoot';
import { newDisk, openTab } from './parkedKit';

let host: HTMLElement;
let svc: AccountServices;
beforeEach(() => {
  svc = fakeServices();
  setAccountServices(svc);
});
afterEach(() => {
  render(null, host);
  host.remove();
  setAccountServices(null);
  setInbox(null);
  h2hState.value = idleState();
  vi.useRealTimers();
});

const HOSTING: Partial<H2hState> = { phase: 'waiting', roomCode: 'NEW234', challenged: 'Momo', challenge: 'host' };
const set = (patch: Partial<H2hState>): Promise<void> => act(() => void (h2hState.value = { ...idleState(), ...patch }));
const flush = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const line = (): string => host.querySelector('[data-wait]')?.textContent ?? '';
const buttons = (): string[] => [...host.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');

async function mount(): Promise<void> {
  const tab = openTab(newDisk());
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store: tab.store, nav: createNav({ minimize: () => undefined }) }}><H2hScreen /></GameCtx.Provider>, host));
}

/** The real inbox on a fake socket, connected, with my challenge to Momo in it; the waiting screen is open. */
async function waiting(over: Parameters<typeof outgoing>[1] = {}, away = false): Promise<InboxBench> {
  const b = inboxBench();
  setInbox(b.inbox);
  b.inbox.start();
  await flush();
  b.live.last().accept();
  b.live.last().hello();
  b.inbox.setOutgoing({ ...outgoing('NEW234', over), away });
  await mount();
  await set(HOSTING);
  return b;
}
const push = (b: InboxBench, frame: Record<string, unknown>): Promise<void> => act(() => b.live.last().serve(frame));

describe('the challenger status lines', () => {
  it('invite stored: "Challenge sent to {name}.", with no room code and nothing about delivery', async () => {
    await waiting();
    expect(line()).toBe('Challenge sent to Momo.');
    expect(host.textContent).not.toContain('NEW234');
    expect(host.textContent).not.toContain('They are not in the game');
    expect(buttons()).not.toContain('Share code');
    expect(host.textContent).not.toMatch(/delivered|received/i);
  });

  it('the friend showed no state in the list: adds the nine-minute sentence', async () => {
    await waiting({}, true);
    expect(line()).toBe('Challenge sent to Momo.');
    expect(host.textContent).toContain('They are not in the game right now. They will see it if they open it in the next 9 minutes.');
  });

  it('invite_status shown, deferred and declined each change the line', async () => {
    const b = await waiting();
    await push(b, { type: 'invite_status', roomCode: 'NEW234', status: 'shown' });
    expect(line()).toBe('Momo is looking at your challenge.');
    await push(b, { type: 'invite_status', roomCode: 'NEW234', status: 'deferred' });
    expect(line()).toBe('Momo is in a match. They will see it after.');
    await push(b, { type: 'invite_status', roomCode: 'NEW234', status: 'declined' });
    expect(line()).toBe('Momo said maybe later.');
  });

  it('the socket dropping changes nothing: no claim is made', async () => {
    const b = await waiting();
    await push(b, { type: 'invite_status', roomCode: 'NEW234', status: 'shown' });
    await act(() => b.live.last().drop(1006));
    expect(line()).toBe('Momo is looking at your challenge.');
  });

  it('expired: the device clock passes expiresAt', async () => {
    // No fixed sleep: a busy CI machine can be slow both to mount and to fire the timer. The line must change by itself
    // once the time is up; it is checked repeatedly for up to 5 s.
    await waiting({ expiresAt: Date.now() + 1500 });
    expect(line()).toBe('Challenge sent to Momo.');
    await vi.waitFor(async () => {
      await flush();
      expect(line()).toBe('No answer. Try again later?');
    }, { timeout: 5000, interval: 100 });
  }, 10_000); // longer than the 5 s wait above, so a slow runner fails on the line it shows and not on the test limit

});

describe('the challenger status lines once the friend said yes', () => {
  it('accepted: "{name} is joining…", from invite_status or from the guest appearing in the lobby', async () => {
    const b = await waiting();
    await push(b, { type: 'invite_status', roomCode: 'NEW234', status: 'accepted' });
    expect(line()).toBe('Momo is joining…');
    b.inbox.setOutgoing(outgoing('NEW234'));
    await set({ ...HOSTING, phase: 'lobby', slot: 1, auto: true, players: [seat(1, 'Me'), seat(2, 'Momo')] });
    expect(line()).toBe('Momo is joining…');
    await set({ ...HOSTING, phase: 'countdown', slot: 1, auto: true });
    expect(host.textContent).toContain('Get ready!');
  });

  it('guest_missing: "{name} did not make it" with Leave', async () => {
    await waiting({ status: 'accepted' });
    await set({ ...HOSTING, phase: 'lobby', slot: 1, auto: true, players: [seat(1, 'Me')], notice: 'guest_missing' });
    expect(line()).toBe('Momo did not make it');
    expect(buttons()).toContain('Leave');
  });

  it('not_connected: "{name} lost connection, waiting…" with Leave', async () => {
    await waiting({ status: 'accepted' });
    await set({ ...HOSTING, phase: 'lobby', slot: 1, auto: true, players: [seat(1, 'Me'), seat(2, 'Momo', { connected: false })], notice: 'not_connected' });
    expect(line()).toBe('Momo lost connection, waiting…');
    expect(buttons()).toContain('Leave');
  });
});

describe('the waiting screen of a friend challenge', () => {
  it('Cancel and leaving the screen both leave the session (the exit hook then calls the cancel route)', async () => {
    await waiting();
    await act(() => ([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel') as HTMLButtonElement).click());
    expect(svc.h2h.leave).toHaveBeenCalledWith(true);
    vi.mocked(svc.h2h.leave).mockClear();
    await act(() => render(null, host)); // Back, or any other way off the screen
    expect(svc.h2h.leave).toHaveBeenCalledWith(true);
  });

  it('leaving the screen because the match started, or from a room-code lobby, leaves nothing', async () => {
    await waiting();
    await set({ ...HOSTING, phase: 'playing', slot: 1 });
    await act(() => render(null, host));
    expect(svc.h2h.leave).not.toHaveBeenCalled();
    await mount();
    await set({ phase: 'lobby', roomCode: 'ABC234', slot: 1, players: [seat(1, 'Me', { auto: undefined })] });
    await act(() => render(null, host));
    expect(svc.h2h.leave).not.toHaveBeenCalled();
  });

  it('asks for fallback polling only while it is open', async () => {
    const box = fakeInbox();
    setInbox(box);
    await mount();
    expect(box.watching).toEqual([]);
    await set(HOSTING);
    expect(box.watching).toEqual(['challenge']);
    await act(() => render(null, host));
    expect(box.watching).toEqual([]);
  });

  it('the expiry timer does not run while the app is in the background', async () => {
    vi.useFakeTimers();
    const box = fakeInbox();
    setInbox(box);
    box.setOutgoing(outgoing('NEW234', { expiresAt: Date.now() + 60_000 }));
    await mount();
    await set(HOSTING);
    expect(vi.getTimerCount()).toBe(1);
    await act(() => void (box.foreground.value = false));
    expect(vi.getTimerCount()).toBe(0);
    await act(() => void vi.advanceTimersByTime(120_000));
    await act(() => void (box.foreground.value = true));
    expect(line()).toBe('No answer. Try again later?');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the guest sees who they are waiting for, and no room code', async () => {
    setInbox(fakeInbox());
    await mount();
    await set({ phase: 'waiting', roomCode: 'ABC234', challenged: 'Zippy', challenge: 'guest' });
    expect(host.textContent).toContain('Waiting for Zippy…');
    expect(host.textContent).not.toContain('ABC234');
    expect(buttons()).toContain('Leave');
  });
});

describe('the Ready button in a friend challenge room', () => {
  it('is not shown when the room starts by itself', async () => {
    setInbox(fakeInbox());
    await mount();
    await set({ ...HOSTING, phase: 'lobby', slot: 1, auto: true, players: [seat(1, 'Me'), seat(2, 'Momo')] });
    expect(buttons().some((b) => /ready/i.test(b))).toBe(false);
  });

  it('still appears when auto is not in force (a v106 opponent), and sends ready; the room code stays hidden', async () => {
    setInbox(fakeInbox());
    await mount();
    await set({ ...HOSTING, phase: 'lobby', slot: 1, auto: false, players: [seat(1, 'Me', { auto: false })] });
    expect(buttons()).toContain('I’m ready');
    expect(host.textContent).not.toContain('NEW234');
    await set({ ...HOSTING, phase: 'lobby', slot: 1, auto: false, players: [seat(1, 'Me'), seat(2, 'Momo', { auto: false })] });
    expect(host.querySelector('[data-wait]')).toBeNull();
    await act(() => ([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'I’m ready') as HTMLButtonElement).click());
    expect(svc.h2h.ready).toHaveBeenCalled();
  });
});

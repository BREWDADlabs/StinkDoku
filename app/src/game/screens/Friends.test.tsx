import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toastMessage } from '../../brand/ui';
import { setAccountServices, type AccountServices } from '../accountServices';
import { GameCtx } from '../context';
import type { InviteFlow } from '../live/inviteFlow';
import { fakeInbox } from '../live/flowKit';
import { inboxBench, invite } from '../live/inboxKit';
import { setInbox, setInviteFlow } from '../live/liveBoot';
import { createNav, type Nav } from '../nav';
import { fakeServices } from '../settings/fakeServices';
import { createGameStore } from '../store/store';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { FriendsScreen } from './Friends';

let host: HTMLElement;
let svc: AccountServices;
let nav: Nav;
const flow = { challenge: vi.fn(async () => true), join: vi.fn(async () => undefined), dispose: vi.fn() };
beforeEach(() => {
  svc = fakeServices();
  setAccountServices(svc);
  flow.challenge.mockClear();
  flow.join.mockClear();
  setInviteFlow(flow as unknown as InviteFlow);
});
afterEach(() => {
  render(null, host);
  host.remove();
  setAccountServices(null);
  setInviteFlow(null);
  setInbox(null);
  vi.unstubAllGlobals();
});

async function mount(): Promise<void> {
  toastMessage.value = '';
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav }}><FriendsScreen /></GameCtx.Provider>, host);
  });
  await flush();
  await flush();
}
const byLabel = (label: string): HTMLElement => host.querySelector(`[aria-label="${label}"]`) as HTMLElement;
const flush = async (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('Friends screen', () => {
  it('shows your code, the friends with streak and record, and the incoming challenge', async () => {
    await mount();
    expect(host.textContent).toContain('ABC 234');
    expect(host.textContent).toContain('Zippy Emberpuff 12');
    expect(host.textContent).toContain('4-day streak · vs you 2 to 1 · played today');
    expect(host.textContent).toContain('Your dragons: 2 of 100');
    expect(host.textContent).toContain('Sleepy Zapwing 07');
  });
  it('adds a friend by code and reloads', async () => {
    await mount();
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Friend code"]') as HTMLInputElement;
    await act(() => {
      input.value = 'abc-234';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => ([...host.querySelectorAll('button')].find((b) => b.textContent === 'Add friend') as HTMLButtonElement).click());
    await flush();
    expect(svc.friends.api.add).toHaveBeenCalledWith('ABC234');
    expect(toastMessage.value).toBe('New Friend added!');
    expect(svc.friends.api.list).toHaveBeenCalledTimes(2);
  });
  it('removes a friend after asking (Keep changes nothing), and a new code reloads the screen', async () => {
    await mount();
    const choose = (text: string) => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent === text) as HTMLButtonElement;
    await act(() => byLabel('Remove Zippy Emberpuff 12').click());
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('Remove Zippy Emberpuff 12?');
    await act(() => choose('Keep').click());
    expect(svc.friends.api.remove).not.toHaveBeenCalled();
    await act(() => byLabel('Remove Zippy Emberpuff 12').click());
    await act(() => choose('Remove').click());
    await flush();
    expect(svc.friends.api.remove).toHaveBeenCalledWith('f1');
    await act(() => ([...host.querySelectorAll('button')].find((b) => b.textContent === 'New code') as HTMLButtonElement).click());
    await flush();
    expect(svc.friends.api.rotateCode).toHaveBeenCalled();
  });
});

describe('Friends screen: challenges and the live inbox', () => {
  it('Challenge goes through the invitation flow, which parks the open game first', async () => {
    await mount();
    await act(() => byLabel('Challenge Mossy Gigglescale 31').click());
    await flush();
    expect(flow.challenge).toHaveBeenCalledWith({ id: 'f2', nickname: 'Mossy Gigglescale 31', state: null });
    expect(svc.friends.api.challenge).not.toHaveBeenCalled(); // never sent from here without a park
  });
  it('tapping an incoming challenge joins it through the invitation flow', async () => {
    await mount();
    await act(() => ([...host.querySelectorAll('button.list-row')].find((b) => b.textContent?.includes('Sleepy Zapwing 07')) as HTMLButtonElement).click());
    await flush();
    expect(flow.join).toHaveBeenCalledWith({ roomCode: 'ROOM42', fromNickname: 'Sleepy Zapwing 07' });
    expect(svc.friends.api.dismissChallenge).not.toHaveBeenCalled();
  });
  it('asks for fallback polling only while it is open, and opens the live socket once the list has loaded', async () => {
    const box = fakeInbox();
    const start = vi.spyOn(box, 'start');
    setInbox(box);
    await mount();
    expect(box.watching).toEqual(['friends']);
    expect(start).toHaveBeenCalled(); // the load registered the device if it was new
    await act(() => render(null, host));
    expect(box.watching).toEqual([]);
  });
  it('offline it says so and offers to try again, with no server call', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    await mount();
    expect(host.textContent).toContain('Dragons need internet for friends.');
    expect(svc.friends.api.list).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Try again');
  });
});

// ---- Who is around, live -----------------------------------------------------------------------------------------
type Row = { id: string; nickname: string; state?: 'online' | 'match' | null; challengeable?: boolean };
const CREW: Row[] = [
  { id: 'f1', nickname: 'Zippy', state: null, challengeable: true },
  { id: 'f2', nickname: 'Mossy', state: 'online', challengeable: true },
  { id: 'f3', nickname: 'amber', state: 'match', challengeable: true },
  { id: 'f4', nickname: 'Bolt', state: null, challengeable: false },
  { id: 'f5', nickname: 'Cinder', state: 'online', challengeable: false },
];
const friendsAre = (friends: Row[]): void => void (svc.friends.api.list = vi.fn(async () => ({ friendCode: 'ABC234', pendingChallenges: 0, friends })) as never);
const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-friend]')];
const row = (id: string): HTMLElement => host.querySelector(`[data-friend="${id}"]`) as HTMLElement;
const names = (): (string | null | undefined)[] => rows().map((r) => r.querySelector('.list-row-label')?.textContent);
const presence = (id: string): string | null => row(id).querySelector('.presence')?.textContent ?? null;
const swords = (name: string): HTMLButtonElement => byLabel(`Challenge ${name}`) as HTMLButtonElement;
const reasonOf = (button: HTMLElement): string | null => document.getElementById(button.getAttribute('aria-describedby') ?? 'none')?.textContent ?? null;

describe('Friends screen: who is around', () => {
  it('a dot and the words "Online" or "In a match" when the state says so, and nothing otherwise', async () => {
    friendsAre(CREW);
    await mount();
    expect(presence('f2')).toBe('Online');
    expect(presence('f3')).toBe('In a match');
    expect(presence('f1')).toBeNull();
    expect(presence('f4')).toBeNull();
    for (const id of ['f2', 'f3', 'f5']) expect(row(id).querySelector('.presence .presence-dot')?.getAttribute('aria-hidden')).toBe('true');
    expect(row('f1').querySelector('.presence-dot')).toBeNull();
    for (const r of rows()) expect(r.textContent).not.toMatch(/last seen|offline|since|\bago\b/i); // never when they were last here
  });

  it('friends who are online or in a match come first, then everyone by name', async () => {
    friendsAre(CREW);
    await mount();
    expect(names()).toEqual(['amber', 'Cinder', 'Mossy', 'Bolt', 'Zippy']);
  });

  it('with live features switched off by the server no friend shows a state', async () => {
    const box = fakeInbox();
    box.status.value = 'off';
    setInbox(box);
    friendsAre(CREW);
    await mount();
    expect(host.querySelector('.presence')).toBeNull();
    expect(names()).toEqual(['amber', 'Bolt', 'Cinder', 'Mossy', 'Zippy']);
    expect(host.textContent).toContain('Sleepy Zapwing 07'); // the challenge the screen loaded is still listed
  });
});

describe('Friends screen: live updates from the inbox', () => {
  it('a friend event changes the dot, the words and the order with no list request', async () => {
    const b = inboxBench();
    setInbox(b.inbox);
    friendsAre(CREW);
    await mount();
    b.live.last().accept();
    await act(() => b.live.last().hello({ friends: [{ id: 'f2', state: 'online' }, { id: 'f3', state: 'match' }, { id: 'f5', state: 'online' }] }));
    expect(names()).toEqual(['amber', 'Cinder', 'Mossy', 'Bolt', 'Zippy']);
    await act(() => b.live.last().serve({ type: 'friend', id: 'f1', state: 'online' }));
    expect(presence('f1')).toBe('Online');
    expect(names()).toEqual(['amber', 'Cinder', 'Mossy', 'Zippy', 'Bolt']);
    await act(() => b.live.last().serve({ type: 'friend', id: 'f2', state: null }));
    await act(() => b.live.last().serve({ type: 'friend', id: 'f1', state: 'match' }));
    expect(presence('f2')).toBeNull();
    expect(presence('f1')).toBe('In a match');
    expect(names()).toEqual(['amber', 'Cinder', 'Zippy', 'Bolt', 'Mossy']);
    expect(svc.friends.api.list).toHaveBeenCalledTimes(1); // the one load when the screen opened
    expect(svc.friends.api.challenges).toHaveBeenCalledTimes(1);
    expect(b.asked).toEqual({ challenges: 0, friends: 0 }); // and the fallback polling never ran
  });

  it('the incoming challenges are the inbox: one arrives and one is called off without a reload', async () => {
    const box = fakeInbox();
    setInbox(box);
    await mount();
    expect(box.invites.value.map((i) => i.roomCode)).toEqual(['ROOM42']); // what the screen loaded went into the inbox
    await act(() => void (box.invites.value = [...box.invites.value, invite('NEW111', 'Momo')]));
    expect(byLabel('Challenges').textContent).toContain('Momo');
    await act(() => void (box.invites.value = [invite('OLD999', 'Gone', { expiresAt: Date.now() - 1 })]));
    expect(byLabel('Challenges')).toBeNull(); // called off, and one that ran out is not offered
    expect(svc.friends.api.challenges).toHaveBeenCalledTimes(1);
  });
});

describe('Friends screen: the swords button', () => {
  it('is disabled with the reason when the friend is not taking challenges, readable and shown on tap', async () => {
    friendsAre(CREW);
    await mount();
    for (const name of ['Bolt', 'Cinder']) {
      expect(swords(name).getAttribute('aria-disabled')).toBe('true');
      expect(swords(name).disabled).toBe(false); // still reachable, so the reason can be read and tapped
      expect(reasonOf(swords(name))).toBe(`${name} is not taking challenges`);
    }
    await act(() => swords('Bolt').click());
    expect(toastMessage.value).toBe('Bolt is not taking challenges');
    expect(flow.challenge).not.toHaveBeenCalled();
  });

  it('is disabled while the friend is in a match, and live again when the match is over', async () => {
    const box = fakeInbox();
    setInbox(box);
    friendsAre(CREW);
    await mount();
    expect(reasonOf(swords('amber'))).toBe('amber is in a match');
    await act(() => swords('amber').click());
    expect(toastMessage.value).toBe('amber is in a match');
    expect(flow.challenge).not.toHaveBeenCalled();
    await act(() => void (box.friends.value = { ...box.friends.value, f3: 'online', f2: 'match' }));
    expect(swords('amber').hasAttribute('aria-disabled')).toBe(false);
    expect(swords('Mossy').getAttribute('aria-disabled')).toBe('true');
    await act(() => swords('amber').click());
    expect(flow.challenge).toHaveBeenCalledWith({ id: 'f3', nickname: 'amber', state: 'online' });
  });

  it('a friend who is online or not around can be challenged, with no reason attached', async () => {
    friendsAre(CREW);
    await mount();
    for (const name of ['Mossy', 'Zippy']) {
      expect(swords(name).hasAttribute('aria-disabled')).toBe(false);
      expect(swords(name).hasAttribute('aria-describedby')).toBe(false);
    }
  });
});

describe('Friends screen: friend requests', () => {
  it('says "Request sent" after adding a code that became a request', async () => {
    svc.friends.api.add = vi.fn(async () => ({ requested: true as const, friend: { nickname: 'Puffy Snortwing 42' } })) as never;
    await mount();
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Friend code"]') as HTMLInputElement;
    await act(() => {
      input.value = 'abc-234';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => ([...host.querySelectorAll('button')].find((b) => b.textContent === 'Add friend') as HTMLButtonElement).click());
    await flush();
    expect(toastMessage.value).toBe('Request sent');
  });
  it('lists incoming friend requests with Accept and Decline', async () => {
    const base = await svc.friends.api.list();
    const list = vi.fn(async () => ({ ...base, requests: [{ id: 'r1', nickname: 'Puffy Snortwing 42' }, { id: 'r2', nickname: 'Burpy Dozywing 10' }] }));
    svc.friends.api.list = list as never;
    await mount();
    const requests = byLabel('Friend requests');
    expect(requests.textContent).toContain('Puffy Snortwing 42');
    expect(requests.querySelectorAll('input, textarea')).toHaveLength(0);
    await act(() => byLabel('Accept Puffy Snortwing 42').click());
    await flush();
    expect(svc.friends.api.acceptRequest).toHaveBeenCalledWith('r1');
    expect(toastMessage.value).toBe('Puffy Snortwing 42 added!');
    await act(() => byLabel('Decline Burpy Dozywing 10').click());
    await flush();
    expect(svc.friends.api.declineRequest).toHaveBeenCalledWith('r2');
    expect(list).toHaveBeenCalledTimes(3); // the first load, then a reload after each answer
  });
  it('shows no request section when there are none', async () => {
    await mount();
    expect(byLabel('Friend requests')).toBeNull();
  });
});

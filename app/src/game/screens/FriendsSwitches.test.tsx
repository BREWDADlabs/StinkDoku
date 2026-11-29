// The two privacy switches at the top of Friends, and the one-time note about online status.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toastMessage } from '../../brand/ui';
import { defaultExtras, defaultSave, defaultSettings, type Extras } from '../../platform/saveTypes';
import { setAccountServices, type AccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { setInbox, setInviteFlow } from '../live/liveBoot';
import { createNav } from '../nav';
import { fakeServices } from '../settings/fakeServices';
import { createGameStore } from '../store/store';
import type { GameStore } from '../store/types';
import { FriendsScreen } from './Friends';

const SHOW = 'Show friends when I’m online';
const LET = 'Let friends challenge me';
const NOTE = 'Your friends cannot see when you are online until you turn that on. They can still challenge you.';

let host: HTMLElement;
let svc: AccountServices;
beforeEach(() => {
  svc = fakeServices();
  setAccountServices(svc);
  toastMessage.value = '';
});
afterEach(() => {
  render(null, host);
  host.remove();
  setAccountServices(null);
  setInviteFlow(null);
  setInbox(null);
});

const flush = async (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
function newStore(extras: Extras = defaultExtras()): GameStore {
  let disk = extras;
  return createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => disk, writeExtras: (e) => ((disk = e), true) },
  });
}
async function mount(store: GameStore = newStore()): Promise<GameStore> {
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><FriendsScreen /></GameCtx.Provider>, host);
  });
  await flush();
  await flush();
  return store;
}
async function close(): Promise<void> {
  await act(() => render(null, host));
  host.remove();
}
const toggle = (label: string): HTMLElement => [...host.querySelectorAll<HTMLElement>('[role=switch]')].find((b) => b.textContent?.includes(label)) as HTMLElement;
const isOn = (label: string): boolean => toggle(label).getAttribute('aria-checked') === 'true';
async function tap(label: string): Promise<void> {
  await act(() => toggle(label).click());
  await flush();
}

describe('Friends screen: the two switches', () => {
  it('sit at the top, above the friend code: online status off and challenges on by default', async () => {
    await mount();
    expect(isOn(SHOW)).toBe(false);
    expect(isOn(LET)).toBe(true);
    const group = host.querySelector('[aria-label="Friends and privacy"]') as HTMLElement;
    expect(group.contains(toggle(SHOW))).toBe(true);
    expect(group.contains(toggle(LET))).toBe(true);
    const code = host.querySelector('[aria-label="Your friend code"]') as HTMLElement;
    expect(group.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a tap saves through the privacy route and is cached in extras.prefs', async () => {
    const store = await mount();
    await tap(SHOW);
    expect(svc.privacy.set).toHaveBeenCalledWith({ showOnline: true });
    expect(isOn(SHOW)).toBe(true);
    expect(store.extras.value.prefs.showOnline).toBe(true);
    await tap(LET);
    expect(svc.privacy.set).toHaveBeenLastCalledWith({ allowChallenges: false });
    expect(isOn(LET)).toBe(false);
    expect(store.extras.value.prefs).toMatchObject({ showOnline: true, allowChallenges: false });
    expect(toastMessage.value).toBe('');
  });

  it('a save that fails puts the switch back and shows a toast', async () => {
    const store = await mount();
    svc.privacy.set = vi.fn(async () => Promise.reject({ code: 'network', status: 0 }));
    await act(() => toggle(LET).click());
    expect(isOn(LET)).toBe(false); // optimistic
    await flush();
    expect(isOn(LET)).toBe(true);
    expect(store.extras.value.prefs.allowChallenges).toBe(true);
    expect(toastMessage.value).toBe('Could not save that. Try again in a moment.');
  });

  it('show what the server has stored, whatever this device cached', async () => {
    svc.privacy.get = vi.fn(async () => ({ showOnline: true, allowChallenges: false }));
    const store = await mount();
    expect(isOn(SHOW)).toBe(true);
    expect(isOn(LET)).toBe(false);
    expect(store.extras.value.prefs).toMatchObject({ showOnline: true, allowChallenges: false });
  });
});

describe('Friends screen: the one-time note', () => {
  it('on the first open it explains that online status is off and that friends can still challenge', async () => {
    const store = await mount();
    expect(host.querySelector('[data-note="privacy"]')?.textContent).toBe(NOTE);
    expect(store.extras.value.friendsNoteSeen).toBe(true); // remembered
  });

  it('is not shown again on the next open', async () => {
    const store = await mount();
    await close();
    await mount(store);
    expect(host.querySelector('[data-note="privacy"]')).toBeNull();
    expect(host.textContent).not.toContain(NOTE);
    await close();
    await mount(newStore({ ...defaultExtras(), friendsNoteSeen: true })); // and after a restart of the app
    expect(host.querySelector('[data-note="privacy"]')).toBeNull();
  });

  it('stays up while the first open lasts, also after a switch is flipped', async () => {
    await mount();
    await tap(LET);
    expect(host.querySelector('[data-note="privacy"]')).not.toBeNull();
  });

  it('a player who already turned online status on is not told it is off', async () => {
    svc.privacy.get = vi.fn(async () => ({ showOnline: true, allowChallenges: true }));
    const store = await mount(newStore({ ...defaultExtras(), prefs: { ...defaultExtras().prefs, showOnline: true } }));
    expect(host.querySelector('[data-note="privacy"]')).toBeNull();
    expect(store.extras.value.friendsNoteSeen).toBe(true);
  });
});

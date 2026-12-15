import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../brand/anim';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { setAccountServices } from './accountServices';
import { GameCtx } from './context';
import { h2hState, idleState } from './h2h/session';
import { createNav, type Nav } from './nav';
import { RaceCard } from './race/RaceCard';
import { FriendsScreen } from './screens/Friends';
import { H2hScreen } from './screens/H2h';
import { fakeServices } from './settings/fakeServices';
import { createGameStore } from './store/store';

let host: HTMLElement;
let nav: Nav;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setAccountServices(fakeServices());
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
  h2hState.value = idleState();
  vi.unstubAllGlobals();
});

const goOffline = (): void => void vi.stubGlobal('navigator', { ...navigator, onLine: false });
async function mount(ui: () => preact.JSX.Element) {
  const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav }}>{ui()}</GameCtx.Provider>, host);
  });
  return store;
}
const button = (label: string): HTMLButtonElement | undefined => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;

describe('the Daily race card offline', () => {
  it('says so up front, with Practice puzzle as the way to play, and not when online', async () => {
    await mount(() => <RaceCard />);
    expect(host.querySelector('.offline-note')).toBeNull();
    render(null, host);
    host.remove();
    goOffline();
    await mount(() => <RaceCard />);
    const note = host.querySelector('.offline-note')?.textContent ?? '';
    expect(note).toContain('offline');
    expect(note).toContain('Practice puzzle');
    expect(note, 'practice never promises the streak').not.toMatch(/streak/i);
  });
  it('drops the note when the connection comes back', async () => {
    goOffline();
    await mount(() => <RaceCard />);
    expect(host.querySelector('.offline-note')).not.toBeNull();
    vi.stubGlobal('navigator', { ...navigator, onLine: true });
    await act(async () => void window.dispatchEvent(new Event('online')));
    expect(host.querySelector('.offline-note')).toBeNull();
  });
});

describe('Daily offline: Practice is the main button and the race is the quiet one', () => {
  const race = (): HTMLButtonElement => button('Start Daily Race') as HTMLButtonElement;
  const practice = (): HTMLButtonElement => button('Practice puzzle') as HTMLButtonElement;
  it('online the race is the gold button and Practice the quiet one; offline they swap, and swap back', async () => {
    const { DailyScreen } = await import('./screens/Daily');
    await mount(() => <DailyScreen />);
    expect(race().className).toContain('btn-primary');
    expect(practice().className).toContain('btn-secondary');
    goOffline();
    await act(async () => void window.dispatchEvent(new Event('offline')));
    expect(race().className).toContain('btn-secondary');
    expect(practice().className).toContain('btn-primary');
    vi.stubGlobal('navigator', { ...navigator, onLine: true });
    await act(async () => void window.dispatchEvent(new Event('online')));
    expect(race().className).toContain('btn-primary');
    expect(practice().className).toContain('btn-secondary');
  });
});

describe('Play a friend offline', () => {
  it('offers Try again and Play a level, and the menu comes back once online', async () => {
    goOffline();
    await mount(() => <H2hScreen />);
    expect(document.body.textContent).toContain('Dragons need internet to play a friend');
    const art = document.querySelector('img.ui-art-offline');
    expect([art?.getAttribute('src'), art?.getAttribute('alt')], 'the dozing dragon, decoration only').toEqual(['art/ui/offline.webp', '']);
    expect(button('Play a level')).toBeDefined();
    await act(() => (button('Try again') as HTMLButtonElement).click());
    expect(button('Create a room'), 'still offline').toBeUndefined();
    vi.stubGlobal('navigator', { ...navigator, onLine: true });
    await act(() => (button('Try again') as HTMLButtonElement).click());
    expect(button('Create a room')).toBeDefined();
  });
  it('Play a level goes to a level', async () => {
    goOffline();
    const store = await mount(() => <H2hScreen />);
    await act(async () => {
      (button('Play a level') as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(store.play.value).not.toBeNull();
    expect(nav.current.value).toBe('play');
  });
});

describe('the Friends screen offline', () => {
  it('shows the dozing dragon above the note, with Try again', async () => {
    goOffline();
    await mount(() => <FriendsScreen />);
    expect(document.body.textContent).toContain('Dragons need internet for friends');
    expect(document.querySelector('img.ui-art-offline')?.getAttribute('src')).toBe('art/ui/offline.webp');
    expect(document.querySelector('.performer'), 'one dragon on the screen, not the waving one over the dozing one').toBeNull();
    expect(button('Try again')).toBeDefined();
  });
});

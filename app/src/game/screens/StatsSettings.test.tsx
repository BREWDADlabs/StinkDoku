import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toastMessage } from '../../brand/ui';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { defaultExtras, defaultSave, defaultSettings, type Extras, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { createGameStore } from '../store/store';
import { setAccountServices, type AccountServices } from '../accountServices';
import { SettingsScreen } from './Settings';
import { StatsScreen } from './Stats';

import { fakeServices } from '../settings/fakeServices';

let host: HTMLElement;
let svc: AccountServices;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  svc = fakeServices();
  setAccountServices(svc);
  toastMessage.value = '';
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
});

async function mount(ui: () => preact.JSX.Element, save: SaveV2 = defaultSave(), extras: Extras = defaultExtras()) {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => extras, writeExtras: () => true },
  });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}>{ui()}</GameCtx.Provider>, host));
  return store;
}
const byLabel = (label: string): HTMLElement => host.querySelector(`[aria-label="${label}"]`) as HTMLElement;
const text = (sel: string): string => host.querySelector(sel)?.textContent ?? '';

describe('Stats screen', () => {
  it('shows Levels won and Dragons placed, per-size rows and the badge count', async () => {
    const save = defaultSave();
    save.levels = { '1': { done: true, stars: 3, seconds: 40 } as never, '2': { done: true, stars: 2, seconds: 20 } as never, '26': { done: true, stars: 1, seconds: 100 } as never };
    save.stats = { games: 3, stars: 6, bestStreak: 2, totalTime: 160, wins: 47 };
    await mount(() => <StatsScreen />, save);
    const t = host.textContent ?? '';
    expect(t).toMatch(/Levels won\s*3/);
    expect(t).toMatch(/Dragons placed\s*47/);
    expect(t).toMatch(/Average time\s*0:53/);
    expect(text('[data-size="5"]')).toContain('0:30');
    expect(text('[data-size="5"]')).toContain('0:20');
    expect(host.querySelectorAll('[data-size]')).toHaveLength(2);
    expect(t).toContain('Badges: 1 of 12');
  });
  it('a new player sees a hint instead of an empty table', async () => {
    await mount(() => <StatsScreen />);
    expect(host.textContent).toContain('Win a level to see numbers here.');
    expect(host.querySelector('table')).toBeNull();
  });
  it('the badges sheet lists all twelve, earned ones marked', async () => {
    const save = defaultSave();
    save.levels = { '1': { done: true, stars: 3, seconds: 40 } as never };
    await mount(() => <StatsScreen />, save);
    await act(() => ([...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Badges')) as HTMLButtonElement).click());
    const items = [...document.querySelectorAll('.badge')];
    expect(items).toHaveLength(12);
    expect(document.querySelector('[data-badge="first-level"]')?.className).toContain('got');
    expect(document.querySelector('[data-badge="levels-10"]')?.className).not.toContain('got');
  });
});

describe('Settings screen', () => {
  it('toggles update the settings that sync with the save', async () => {
    const store = await mount(() => <SettingsScreen />);
    const sound = [...host.querySelectorAll('[role=switch]')].find((b) => b.textContent?.includes('Game sounds')) as HTMLElement;
    await act(() => sound.click());
    expect(store.settings.value.sound).toBe(false);
    const shade = [...host.querySelectorAll('[role=switch]')].find((b) => b.textContent?.includes('Shade blocked')) as HTMLElement;
    await act(() => shade.click());
    expect(store.settings.value.autoShade).toBe(false);
  });
  it('new preferences stay on the device in extras.prefs', async () => {
    const store = await mount(() => <SettingsScreen />);
    const radio = (group: string, label: string): HTMLElement =>
      [...(byLabel(group).querySelectorAll('[role=radio]') as NodeListOf<HTMLElement>)].find((b) => b.textContent === label) as HTMLElement;
    await act(() => radio('Text size', 'Large').click());
    await act(() => radio('Motion', 'Reduce').click());
    const relaxed = [...host.querySelectorAll('[role=switch]')].find((b) => b.textContent?.includes('Relaxed')) as HTMLElement;
    await act(() => relaxed.click());
    expect(store.extras.value.prefs).toMatchObject({ textSize: 'large', motion: 'reduce', relaxed: true });
    await act(() => radio('Theme', 'Dark').click());
    expect(store.settings.value.theme).toBe('dark');
  });
  it('on the web the reminder is explained instead of a dead switch', async () => {
    await mount(() => <SettingsScreen />);
    expect(host.textContent).toContain('Daily reminders are in the phone apps.');
  });
});

describe('Settings screen: Friends and privacy', () => {
  const SHOW = 'Show friends when I’m online';
  const LET = 'Let friends challenge me';
  const group = (): HTMLElement => byLabel('Friends and privacy');
  const toggle = (label: string): HTMLElement => [...group().querySelectorAll<HTMLElement>('[role=switch]')].find((b) => b.textContent?.includes(label)) as HTMLElement;
  const isOn = (label: string): boolean => toggle(label).getAttribute('aria-checked') === 'true';
  const flush = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  const tap = async (label: string): Promise<void> => {
    await act(() => toggle(label).click());
    await flush();
  };

  it('has both switches under their own heading: online status off, challenges on', async () => {
    await mount(() => <SettingsScreen />);
    await flush();
    expect(group().querySelector('h2')?.textContent).toBe('Friends and privacy');
    expect(isOn(SHOW)).toBe(false);
    expect(isOn(LET)).toBe(true);
  });

  it('both switches go to the server and come back: what is shown is what the route answered', async () => {
    const store = await mount(() => <SettingsScreen />);
    await flush();
    await tap(SHOW);
    await tap(LET);
    expect(vi.mocked(svc.privacy.set).mock.calls).toEqual([[{ showOnline: true }], [{ allowChallenges: false }]]);
    expect(isOn(SHOW)).toBe(true);
    expect(isOn(LET)).toBe(false);
    expect(store.extras.value.prefs).toMatchObject({ showOnline: true, allowChallenges: false });
    expect(store.settings.value).not.toHaveProperty('showOnline'); // never in the settings that sync with the save
    await tap(SHOW);
    await tap(LET);
    expect(await svc.privacy.get()).toEqual({ showOnline: false, allowChallenges: true });
    expect(isOn(SHOW)).toBe(false);
    expect(isOn(LET)).toBe(true);
  });

  it('opened again, the switches show what the server stored', async () => {
    await svc.privacy.set({ showOnline: true });
    const store = await mount(() => <SettingsScreen />);
    await flush();
    expect(isOn(SHOW)).toBe(true);
    expect(store.extras.value.prefs.showOnline).toBe(true);
  });

  it('a save that fails puts the switch back and says so', async () => {
    await mount(() => <SettingsScreen />);
    await flush();
    svc.privacy.set = vi.fn(async () => Promise.reject({ code: 'network', status: 0 }));
    await tap(SHOW);
    expect(isOn(SHOW)).toBe(false);
    expect(toastMessage.value).toBe('Could not save that. Try again in a moment.');
  });
});

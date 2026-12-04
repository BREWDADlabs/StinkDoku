import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { setAccountServices, type AccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { SettingsScreen } from '../screens/Settings';
import { createGameStore } from '../store/store';
import { fakeServices } from './fakeServices';

let host: HTMLElement;
let svc: AccountServices;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  svc = fakeServices();
  setAccountServices(svc);
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
  vi.unstubAllGlobals();
});

async function mount() {
  const save = defaultSave();
  save.unlocked = 9;
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><SettingsScreen /></GameCtx.Provider>, host);
    await Promise.resolve();
  });
  return store;
}
const rows = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('.settings-group button.list-row')];
const row = (label: string): HTMLButtonElement => rows().find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
const inDialog = (label: string): HTMLButtonElement | undefined => {
  const all = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button, .sheet button')];
  const own = (b: HTMLButtonElement): string => b.querySelector('.list-row-label')?.textContent ?? b.textContent ?? '';
  return all.find((b) => own(b) === label) ?? all.find((b) => own(b).includes(label));
};
const flush = async (): Promise<void> => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('the link sheets say what travels', () => {
  it('the code sheet warns that offline wins made after the code do not come along', async () => {
    await mount();
    await act(() => row('Link a device').click());
    await act(() => inDialog('Show a link code')?.click());
    await flush();
    expect(document.body.textContent).toContain('Anything you win offline after this code is made will not come along.');
  });
  it('the join sheet says exactly what travels and what stays on each device', async () => {
    await mount();
    await act(() => row('Link a device').click());
    await act(() => inDialog('I have a link code')?.click());
    await flush();
    const text = document.body.textContent ?? '';
    expect(text).toContain('same name, friends, levels and stats');
    expect(text).toContain('Scrapbook pictures and layout settings stay on each device.');
    expect(text).not.toContain('same name, friends and progress');
  });
});

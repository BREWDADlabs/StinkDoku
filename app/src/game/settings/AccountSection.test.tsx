import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { toastMessage } from '../../brand/ui';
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

describe('account section', () => {
  it('shows the nickname and the rows (no platform row on the web)', async () => {
    await mount();
    expect(row('Nickname').textContent).toContain('Test Dragon 01');
    expect(rows().map((b) => b.querySelector('.list-row-label')?.textContent)).toEqual(['Nickname', 'Link a device', 'Reset progress', 'Delete my data']);
  });
  it('offers the platform row when the platform supports sign-in', async () => {
    svc.platform.services.isAvailable = vi.fn(async () => ({ available: true, platform: 'ios' })) as never;
    await mount();
    await flush();
    expect(row('Sign in with Game Center')).toBeDefined();
  });
  it('Link a device: a code is shown formatted, and the menu opens first', async () => {
    await mount();
    await act(() => row('Link a device').click());
    expect(document.body.textContent).toContain('Show a link code');
    await act(() => inDialog('Show a link code')?.click());
    await flush();
    expect(svc.identity.link.createCode).toHaveBeenCalled();
    expect(document.body.textContent).toContain('ABCD EFGH');
  });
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
  it('joining a code links the device and says who you are now', async () => {
    await mount();
    await act(() => row('Link a device').click());
    await act(() => inDialog('I have a link code')?.click());
    await flush();
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Link code"]') as HTMLInputElement;
    await act(() => {
      input.value = 'abcd-efgh';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => inDialog('Link this device')?.click());
    await flush();
    expect(svc.identity.link.join).toHaveBeenCalledWith('ABCDEFGH');
    expect(svc.sync.now).toHaveBeenCalled();
    expect(toastMessage.value).toContain('Linked! You are now Joined Dragon.');
  });
  it('the devices list marks this device and unlinks another one', async () => {
    await mount();
    await act(() => row('Link a device').click());
    await act(() => inDialog('Devices')?.click());
    await flush();
    expect(document.body.textContent).toContain('Web browser (this device)');
    await act(() => inDialog('Unlink')?.click());
    await flush();
    expect(svc.identity.link.unlink).toHaveBeenCalledWith('d1');
  });
});

describe('account section: reset, delete, nickname', () => {
  it('Reset progress asks first, then clears everything and tells the player', async () => {
    const store = await mount();
    await act(() => row('Reset progress').click());
    expect(document.body.textContent).toContain('Reset progress?');
    await act(() => inDialog('Reset')?.click());
    await flush();
    await flush();
    expect(store.save.value.unlocked).toBe(1);
    expect(svc.identity.restart).toHaveBeenCalled();
  });
  it('Delete my data asks first, and Cancel changes nothing', async () => {
    const store = await mount();
    await act(() => row('Delete my data').click());
    expect(document.body.textContent).toContain('Delete my data?');
    await act(() => inDialog('Cancel')?.click());
    expect(svc.identity.routes.deleteDevice).not.toHaveBeenCalled();
    expect(store.save.value.unlocked).toBe(9);
    await act(() => row('Delete my data').click());
    await act(() => inDialog('Delete everything')?.click());
    await flush();
    await flush();
    expect(svc.identity.routes.deleteDevice).toHaveBeenCalled();
    expect(svc.identity.clearStorage).toHaveBeenCalled();
    expect(store.save.value.unlocked).toBe(1);
  });
  it('picks a nickname from the server suggestions', async () => {
    await mount();
    await act(() => row('Nickname').click());
    await flush();
    expect(document.body.textContent).toContain('Sleepy Zapwing 07');
    await act(() => [...document.querySelectorAll<HTMLButtonElement>('button.list-row')].find((b) => b.textContent?.includes('Zippy Emberpuff 12'))?.click());
    await flush();
    expect(svc.identity.routes.setNickname).toHaveBeenCalledWith('Zippy Emberpuff 12');
  });
  it('offers no field to type a name, even when a server still allows typing', async () => {
    await mount();
    await act(() => row('Nickname').click());
    await flush();
    expect(document.body.textContent).toContain('Sleepy Zapwing 07');
    expect(document.querySelector('.sheet input, [role=dialog] input')).toBeNull();
    expect(document.body.textContent).not.toContain('Or type your own');
    expect(inDialog('More names')).toBeTruthy();
    expect(inDialog('Surprise me')).toBeTruthy();
  });
  it('online rows say so when there is no connection, and Reset still works offline', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    await mount();
    await act(() => row('Nickname').click());
    expect(toastMessage.value).toBe('Dragons need internet for that.');
    expect(document.body.textContent).not.toContain('Pick a dragon name');
    await act(() => row('Reset progress').click());
    expect(document.body.textContent).toContain('Reset progress?');
  });
});

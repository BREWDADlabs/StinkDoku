import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { toastMessage } from '../../brand/ui';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { setAccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { SettingsScreen } from '../screens/Settings';
import { createGameStore } from '../store/store';
import { fakeServices } from './fakeServices';

let host: HTMLElement;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  toastMessage.value = '';
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
  vi.unstubAllGlobals();
});

async function tapDeleteOffline(hasCreds: boolean): Promise<void> {
  const svc = fakeServices();
  if (!hasCreds) (svc.identity as { loadCreds: () => null }).loadCreds = () => null;
  setAccountServices(svc);
  vi.stubGlobal('navigator', { ...navigator, onLine: false });
  const save = defaultSave();
  save.unlocked = 9;
  const store = createGameStore({ persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><SettingsScreen /></GameCtx.Provider>, host);
    await Promise.resolve();
  });
  const row = [...host.querySelectorAll('button.list-row')].find((b) => b.textContent?.includes('Delete my data')) as HTMLElement;
  await act(() => row.click());
}

describe('Delete my data offline', () => {
  it('opens the confirm sheet when there is no online id (nothing on a server to delete)', async () => {
    await tapDeleteOffline(false);
    expect(document.body.textContent).toContain('Delete my data?');
  });
  it('still refuses when this device has an online id', async () => {
    await tapDeleteOffline(true);
    expect(toastMessage.value).toBe('Dragons need internet for that.');
    expect(document.body.textContent).not.toContain('Delete everything');
  });
});

import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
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
  setAccountServices(fakeServices());
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
});

describe('Reset progress and Delete my data', () => {
  it('sit in a group of their own under their own heading, apart from the account rows, with the same labels and order', async () => {
    const save = defaultSave();
    save.unlocked = 9;
    const store = createGameStore({ persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
    host = document.createElement('div');
    document.body.append(host);
    await act(async () => {
      render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><SettingsScreen /></GameCtx.Provider>, host);
      await Promise.resolve();
    });
    const groupOf = (label: string): Element | null => [...host.querySelectorAll('.settings-group button.list-row')].find((b) => b.textContent?.includes(label))?.closest('.settings-group') ?? null;
    const reset = groupOf('Reset progress');
    expect(reset).not.toBeNull();
    expect(reset).toBe(groupOf('Delete my data'));
    expect(reset).not.toBe(groupOf('Link a device'));
    expect(reset?.querySelector('h2')?.textContent).toBe('Start over');
    expect([...(reset?.querySelectorAll('button.list-row') ?? [])].map((b) => b.textContent)).toEqual([expect.stringContaining('Reset progress'), expect.stringContaining('Delete my data')]);
  });
});

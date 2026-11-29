import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { createPuzzleSource } from '../../platform/gen';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { storage } from '../../platform/storage';
import { GameCtx } from '../context';
import { setPuzzleSource } from '../levelFlow';
import { clearErrors } from '../errors';
import { createNav, type Nav } from '../nav';
import { createGameStore } from '../store/store';
import { TesterMenu } from './TesterMenu';

let host: HTMLElement;
let nav: Nav;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setPuzzleSource(createPuzzleSource({ makeWorker: () => null }));
  clearErrors();
});
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
  }
  setSharedAnimator(null);
  setPuzzleSource(null);
  storage.remove('stinky-api-base');
  storage.remove('stinky-friends-live');
  vi.useRealTimers();
});

async function mount(ui: () => preact.JSX.Element, unlocked = 12) {
  const save = defaultSave();
  save.unlocked = unlocked;
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav }}>{ui()}</GameCtx.Provider>, host);
  });
  return store;
}
const press = (label: string): Promise<void> => act(() => ([...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement).click());

describe('the Friends Live switch in the tester menu', () => {
  it('turns Friends Live on and off for this device, and reloads (it is off until a tester turns it on)', async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    expect(storage.get('stinky-friends-live')).toBeFalsy();
    await mount(() => <TesterMenu open onClose={() => undefined} reload={reload} />);
    await press('Friends Live is off (tap to turn on)');
    expect(storage.get('stinky-friends-live')).toBe('1');
    vi.advanceTimersByTime(600);
    expect(reload).toHaveBeenCalledOnce();
    await press('Friends Live is ON (tap to turn off)');
    expect(storage.get('stinky-friends-live')).toBeFalsy();
  });
});

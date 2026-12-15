import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { progressFromLocal } from '../../core/progressLocal';
import { defaultExtras, defaultSave, defaultSettings, type Extras, type SaveV2 } from '../../platform/saveTypes';
import { setAccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { H2hScreen } from '../screens/H2h';
import { fakeServices } from '../settings/fakeServices';
import { createGameStore } from '../store/store';
import { h2hState, idleState } from './session';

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
  h2hState.value = idleState();
});

async function open(save: SaveV2, extras: Extras = defaultExtras()) {
  const writeExtras = vi.fn(() => true);
  const store = createGameStore({ persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => extras, writeExtras } });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><H2hScreen /></GameCtx.Provider>, host);
  });
  const radios = [...document.querySelectorAll('[role=radio]')] as HTMLElement[];
  const chosen = (): string | undefined => radios.find((r) => r.getAttribute('aria-checked') === 'true')?.textContent ?? undefined;
  return { store, radios, chosen, writeExtras };
}
const OLD: SaveV2 = { ...defaultSave(), unlocked: 12 };

describe('the Friends room size default', () => {
  it('a truly new save opens on 6x6; an existing save, and a linked device with restored progress, on 9x9', async () => {
    expect((await open(defaultSave())).chosen()).toBe('6×6');
    render(null, host);
    host.remove();
    expect((await open(OLD)).chosen()).toBe('9×9');
  });
  it('remembers the last size picked on this device, and only once one was picked', async () => {
    const a = await open(OLD);
    expect(a.writeExtras, 'just opening writes nothing').not.toHaveBeenCalled();
    await act(() => a.radios[1]?.click());
    expect(a.store.extras.value.h2hSize).toBe(7);
    render(null, host);
    host.remove();
    expect((await open(OLD, { ...defaultExtras(), h2hSize: 7 })).chosen()).toBe('7×7');
  });
  it('is local to this device: it is not part of the synced progress', async () => {
    const a = await open(OLD);
    await act(() => a.radios[0]?.click());
    expect(a.store.extras.value.h2hSize).toBe(6);
    const blob = JSON.stringify(progressFromLocal(a.store.save.value, a.store.settings.value, 0, a.store.extras.value as never));
    expect(blob).not.toContain('h2h');
  });
});

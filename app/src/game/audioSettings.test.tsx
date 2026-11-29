import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameAudio } from '../brand/audio';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/save';
import { useAudioSettings } from './homeMusic';
import { setGameAudio } from './services';
import { createGameStore } from './store/store';
import type { GameStore } from './store/types';

function fakeAudio() {
  const a = { play: vi.fn(() => true), setEnabled: vi.fn(), setVolume: vi.fn(), setMusicEnabled: vi.fn(), setMusicVolume: vi.fn(), unlock: vi.fn(), loadManifest: async () => false, startMusic: async () => false, stopMusic: vi.fn(), isEnabled: () => true, isMusicEnabled: () => true, musicOutput: () => null };
  return a as typeof a & GameAudio;
}

function Probe({ store }: { store: GameStore }) {
  useAudioSettings(store);
  return null;
}

describe('the audio settings apply the moment they change, on any screen', () => {
  let host: HTMLElement;
  let audio: ReturnType<typeof fakeAudio>;
  beforeEach(() => {
    audio = fakeAudio();
    setGameAudio(audio);
    host = document.createElement('div');
    document.body.append(host);
  });
  afterEach(() => {
    render(null, host);
    host.remove();
    setGameAudio(null);
  });

  it('game sounds switch, game sounds volume, music switch and music volume each reach the audio at once', async () => {
    const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
    await act(async () => render(<Probe store={store} />, host));
    await act(async () => store.updateSettings({ sound: false }));
    expect(audio.setEnabled).toHaveBeenLastCalledWith(false);
    await act(async () => store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, volume: 0.3 } })));
    expect(audio.setVolume).toHaveBeenLastCalledWith(0.3);
    await act(async () => store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, musicVolume: 0.6 } })));
    expect(audio.setMusicVolume).toHaveBeenLastCalledWith(0.6);
    expect(audio.setVolume).toHaveBeenLastCalledWith(0.3); // the other volume is untouched
    await act(async () => store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, music: false } })));
    expect(audio.setMusicEnabled).toHaveBeenLastCalledWith(false);
    expect(audio.setEnabled).toHaveBeenLastCalledWith(false); // and the game sounds switch is not changed by it
    store.dispose();
  });
});

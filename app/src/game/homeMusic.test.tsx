import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';
import { createAudio } from '../brand/audio';
import { fakeContext } from '../brand/audioFake';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { useMusic } from './homeMusic';
import { setGameAudio } from './services';
import { createGameStore } from './store/store';
import type { GameStore } from './store/types';

function Probe({ store }: { store: GameStore }) {
  useMusic(store, 'home');
  return null;
}
const setHidden = (v: boolean): void => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
};

// The track takes a moment to load and decode. If the app goes to the background in that moment, it must not then start
// playing behind the player's back and keep looping.
describe('home music and a quick trip to the background', () => {
  it('does not start playing after the app was hidden while the track was still loading', async () => {
    const f = fakeContext();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const audio = createAudio({
      createContext: () => f.ctx,
      fetchImpl: async (url) => {
        if (url.endsWith('.m4a')) await gate; // the 30 MB decode / slow fetch of the track
        return { ok: true, json: async () => ({ music: 'music.m4a' }), arrayBuffer: async () => new ArrayBuffer(8) };
      },
    });
    setGameAudio(audio);
    audio.unlock();
    const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
    const host = document.createElement('div');
    document.body.append(host);
    setHidden(false);
    await act(async () => render(<Probe store={store} />, host)); // Home shows: the music starts loading
    await new Promise((r) => setTimeout(r, 10));
    setHidden(true); // the player switches away / locks the phone while it loads -> stopMusic() (nothing to stop yet)
    release();
    await new Promise((r) => setTimeout(r, 20));
    const looping = f.sources.filter((s) => s.loop && s.started);
    expect(document.hidden).toBe(true);
    expect(looping.length).toBe(0);
    setHidden(false);
    render(null, host);
    setGameAudio(null);
    store.dispose();
  });
});

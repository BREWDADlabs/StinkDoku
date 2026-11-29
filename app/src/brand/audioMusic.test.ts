import { describe, expect, it } from 'vitest';
import { createAudio } from './audio';
import { fakeContext } from './audioFake';

describe('the Home music', () => {
  const manifest = { files: { puff: 'puff.m4a' }, music: 'theme.m4a' };
  const withFiles = () => {
    const f = fakeContext();
    const fetched: string[] = [];
    const audio = createAudio({
      createContext: () => f.ctx,
      fetchImpl: async (url) => {
        fetched.push(url);
        return { ok: true, json: async () => manifest, arrayBuffer: async () => new ArrayBuffer(8) };
      },
    });
    return { audio, fetched, ...f };
  };

  it('music fades in when it starts, loops, fades out when stopped, and starts again after', async () => {
    const { audio, sources, gains } = withFiles();
    audio.unlock();
    expect(await audio.startMusic()).toBe(true); // the manifest is read by startMusic itself
    expect(sources.find((s) => s.kind === 'noise' && s.started)?.loop).toBe(true);
    const fade = gains.find((g) => g.gain.ramps.some(([v]) => v > 0 && v < 1)); // a ramp up from silence
    audio.stopMusic();
    expect(fade?.gain.ramps.at(-1)?.[0]).toBe(0); // a ramp back down
    expect(await audio.startMusic()).toBe(true);
  });

  it('the decoded music is let go when it stops, and read again when it starts', async () => {
    const { audio, fetched } = withFiles();
    audio.unlock();
    await audio.startMusic();
    const reads = (): number => fetched.filter((u) => u === 'sounds/theme.m4a').length;
    expect(reads()).toBe(1);
    audio.stopMusic();
    await audio.startMusic();
    expect(reads()).toBe(2);
  });
});

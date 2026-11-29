import { describe, expect, it } from 'vitest';
import { SOUND_NAMES, createAudio, recipe, type SoundName } from './audio';
import { audioWith, fakeContext } from './audioFake';

describe('sound recipes', () => {
  it('tap: sine 660 Hz, 40 ms, gain 0.08', () => {
    expect(recipe('tap').tones).toEqual([{ type: 'sine', freq: 660, dur: 0.04, gain: 0.08, at: 0 }]);
  });
  it('claw: 3 band-passed noise bursts (2.5 kHz, Q 4), 25 ms each, 18 ms apart, gain 0.12', () => {
    const n = recipe('claw').noises;
    expect(n).toHaveLength(3);
    for (const b of n) expect(b).toMatchObject({ filter: 'bandpass', freq: 2500, q: 4, dur: 0.025, gain: 0.12 });
    expect(n.map((b) => b.at)).toEqual([0, 0.043, 0.086]);
  });
  it('erase: noise low-pass sweeping 3 kHz to 500 Hz, 60 ms, gain 0.08', () => {
    expect(recipe('erase').noises).toEqual([{ dur: 0.06, gain: 0.08, filter: 'lowpass', freq: 3000, endFreq: 500, at: 0 }]);
  });
  it('place: triangle 523 then 784 Hz, 90 ms each, plus sine 110 Hz 80 ms, gain 0.15', () => {
    const t = recipe('place').tones;
    expect(t.map((x) => [x.type, x.freq, x.dur, x.gain, x.at])).toEqual([
      ['triangle', 523, 0.09, 0.15, 0],
      ['triangle', 784, 0.09, 0.15, 0.09],
      ['sine', 110, 0.08, 0.15, 0],
    ]);
  });
  it('puff: noise low-pass 900 to 200 Hz over 350 ms plus sine 140 to 70 Hz, gain 0.25', () => {
    const r = recipe('puff');
    expect(r.noises[0]).toMatchObject({ filter: 'lowpass', freq: 900, endFreq: 200, dur: 0.35, gain: 0.25 });
    expect(r.tones[0]).toMatchObject({ type: 'sine', freq: 140, endFreq: 70, gain: 0.25 });
  });
  it('hint, lineDone, win, open, close, tick, go', () => {
    expect(recipe('hint').tones[0]).toMatchObject({ type: 'sine', freq: 880, endFreq: 1175, dur: 0.16, gain: 0.1 });
    expect(recipe('lineDone').tones.map((x) => x.freq)).toEqual([659, 784, 988]);
    expect(recipe('lineDone').tones[0]).toMatchObject({ type: 'triangle', dur: 0.07, gain: 0.1 });
    expect(recipe('win').tones.map((x) => x.freq)).toEqual([523, 659, 784, 1047]);
    expect(recipe('win').tones[0]).toMatchObject({ type: 'triangle', dur: 0.11, gain: 0.18 });
    expect(recipe('open').tones[0]).toMatchObject({ freq: 420, dur: 0.03, gain: 0.05 });
    expect(recipe('close').tones[0]).toMatchObject({ freq: 320, dur: 0.03, gain: 0.05 });
    expect(recipe('tick').tones[0]).toMatchObject({ type: 'square', freq: 880, dur: 0.05, gain: 0.08 });
    expect(recipe('go').tones[0]).toMatchObject({ type: 'square', freq: 1320, dur: 0.2, gain: 0.08 });
  });
  it('flame rises with each flame: 784 Hz x (1 + 0.25 x index), 120 ms', () => {
    expect([0, 1, 2].map((i) => recipe('flame', i).tones[0]?.freq)).toEqual([784, 980, 1176]);
    expect(recipe('flame').tones[0]?.dur).toBe(0.12);
  });
});

describe('playing sounds', () => {
  it('plays nothing until unlocked (browsers block audio before a tap)', () => {
    const { audio, sources } = audioWith();
    expect(audio.play('tap')).toBe(false);
    expect(sources).toHaveLength(0);
  });

  it('a context the phone put back to sleep is woken by the next sound and the next unlock', () => {
    const f = fakeContext();
    const audio = createAudio({ createContext: () => f.ctx as unknown as AudioContext });
    audio.unlock();
    expect(f.log.resumed).toBe(1);
    (f.ctx as { state: string }).state = 'interrupted'; // iOS after a call or a trip to the background
    audio.play('place');
    expect(f.log.resumed).toBe(2);
    (f.ctx as { state: string }).state = 'suspended';
    audio.unlock();
    expect(f.log.resumed).toBe(3);
    audio.unlock(); // already running: nothing to do
    expect(f.log.resumed).toBe(3);
  });

  it('unlock creates one context and resumes it', () => {
    const { audio, log } = audioWith();
    audio.unlock();
    audio.unlock();
    expect(log.resumed).toBe(1);
  });

  it('every name schedules nodes once unlocked', () => {
    for (const name of SOUND_NAMES) {
      const { audio, sources } = audioWith();
      audio.unlock();
      expect(audio.play(name as SoundName), name).toBe(true);
      const r = recipe(name as SoundName);
      expect(sources, name).toHaveLength(r.tones.length + r.noises.length);
      expect(sources.every((s) => s.started), name).toBe(true);
    }
  });

});

describe('scheduling and settings', () => {
  it('schedules each tone at the right frequency and time', () => {
    const { audio, sources } = audioWith();
    audio.unlock();
    audio.play('win');
    const osc = sources.filter((s) => s.kind === 'osc');
    expect(osc.map((o) => o.frequency?.values[0]?.[0])).toEqual([523, 659, 784, 1047]);
    expect(osc.map((o) => o.startedAt?.[0])).toEqual([10, 10.11, 10.22, 10.33].map((t) => expect.closeTo(t, 6)));
  });

  it('a noise burst runs through a filter with the recipe settings', () => {
    const { audio, filters } = audioWith();
    audio.unlock();
    audio.play('claw');
    expect(filters).toHaveLength(3);
    expect(filters[0]?.type).toBe('bandpass');
    expect(filters[0]?.frequency.values[0]?.[0]).toBe(2500);
    expect(filters[0]?.Q.values[0]?.[0]).toBe(4);
  });

  it('disabled plays nothing; turning it back on plays again', () => {
    const { audio, sources } = audioWith();
    audio.unlock();
    audio.setEnabled(false);
    expect(audio.play('place')).toBe(false);
    expect(sources).toHaveLength(0);
    audio.setEnabled(true);
    expect(audio.play('place')).toBe(true);
    expect(sources.length).toBeGreaterThan(0);
  });

  it('volume scales the master gain and is clamped to 0..1', () => {
    const { audio, gains } = audioWith();
    audio.unlock();
    audio.setVolume(0.4);
    expect(gains[0]?.gain.value).toBe(0.4);
    audio.setVolume(5);
    expect(gains[0]?.gain.value).toBe(1);
    audio.setVolume(-1);
    expect(gains[0]?.gain.value).toBe(0);
  });
});

describe('sound files and music from the manifest', () => {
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

  it('plays a listed file instead of the made sound', async () => {
    const { audio, sources, fetched } = withFiles();
    audio.unlock();
    expect(await audio.loadManifest()).toBe(true);
    audio.play('puff');
    await new Promise((r) => setTimeout(r, 0));
    expect(fetched).toContain('sounds/puff.m4a');
    expect(sources.filter((s) => s.kind === 'osc')).toHaveLength(0);
    expect(sources.filter((s) => s.kind === 'noise' && s.started)).toHaveLength(1);
    audio.play('tap');
    expect(sources.filter((s) => s.kind === 'osc')).toHaveLength(1);
  });

  it('falls back to made sounds when the manifest is missing', async () => {
    const { audio, sources } = audioWith();
    audio.unlock();
    expect(await audio.loadManifest()).toBe(false);
    audio.play('puff');
    expect(sources.length).toBeGreaterThan(0);
  });

  it('has no music unless the manifest lists it', async () => {
    const none = audioWith();
    none.audio.unlock();
    expect(await none.audio.startMusic()).toBe(false);
    const { audio, sources } = withFiles();
    audio.unlock();
    await audio.loadManifest();
    expect(await audio.startMusic()).toBe(true);
    expect(sources.some((s) => s.kind === 'noise' && s.started)).toBe(true);
    audio.setMusicEnabled(false);
    expect(await audio.startMusic()).toBe(false);
  });
});


describe('music and game sounds are separate', () => {
  it('music has its own volume and switch, separate from the game sounds', async () => {
    const { audio, gains } = audioWith();
    audio.unlock();
    audio.setVolume(0.4);
    audio.setMusicVolume(0.7);
    expect(gains[0]?.gain.value).toBe(0.4); // game sounds
    expect(gains[1]?.gain.value).toBe(0.7); // music
    audio.setVolume(0.1);
    expect(gains[1]?.gain.value).toBe(0.7);
    audio.setMusicVolume(2);
    expect(gains[1]?.gain.value).toBe(1);
    expect(gains[0]?.gain.value).toBe(0.1);
    audio.setEnabled(false);
    expect(audio.isMusicEnabled()).toBe(true); // turning the game sounds off leaves the music alone
    audio.setMusicEnabled(false);
    expect(audio.isMusicEnabled()).toBe(false);
    expect(audio.isEnabled()).toBe(false);
  });
});

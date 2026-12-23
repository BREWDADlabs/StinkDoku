// Game sound. Each sound is made with Web Audio from a recipe (below); a file listed for it in sounds/manifest.json
// plays instead, so a recorded sound drops in by file name with no code change. No music unless the manifest lists `music`.
import { hashString, rng } from '../core/rng';

export type SoundName =
  | 'tap' | 'claw' | 'erase' | 'place' | 'puff' | 'hint' | 'lineDone' | 'win' | 'flame' | 'open' | 'close' | 'tick' | 'go';

export const SOUND_NAMES: readonly SoundName[] = [
  'tap', 'claw', 'erase', 'place', 'puff', 'hint', 'lineDone', 'win', 'flame', 'open', 'close', 'tick', 'go',
];

export interface SoundManifest {
  files?: Partial<Record<SoundName, string>>;
  music?: string;
}

export interface AudioOptions {
  /** Creates the AudioContext (replaced by a fake in tests). */
  createContext?: () => AudioContext;
  fetchImpl?: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;
  base?: string;
}

export interface GameAudio {
  /** Creates and resumes the AudioContext. Call from the first tap (browsers block audio before). */
  unlock(): void;
  /** Plays a sound. `index` only matters for 'flame' (it rises with each flame). Returns true when it played. */
  play(name: SoundName, index?: number): boolean;
  /** Game sounds (the effects) on or off. */
  setEnabled(on: boolean): void;
  /** Game sounds volume, 0 to 1. */
  setVolume(volume: number): void;
  /** Music on or off (the Home music). Independent of the game sounds. */
  setMusicEnabled(on: boolean): void;
  /** Music volume, 0 to 1. Independent of the game sounds volume. */
  setMusicVolume(volume: number): void;
  loadManifest(): Promise<boolean>;
  startMusic(): Promise<boolean>;
  stopMusic(): void;
  isEnabled(): boolean;
  isMusicEnabled(): boolean;
  /** The sound engine and the music's volume control (for streamed picture music); null before the first tap. */
  musicOutput(): { ctx: AudioContext; bus: GainNode } | null;
}

interface Tone {
  type: OscillatorType;
  freq: number;
  endFreq?: number;
  dur: number;
  gain: number;
  at: number;
}

interface Noise {
  dur: number;
  gain: number;
  filter: BiquadFilterType;
  freq: number;
  endFreq?: number;
  q?: number;
  at: number;
}

const ms = (n: number): number => n / 1000;

/** The recipe for each sound: tones and noise bursts, with times in seconds from now. */
export function recipe(name: SoundName, index = 0): { tones: Tone[]; noises: Noise[] } {
  const tone = (t: Tone): Tone => t;
  switch (name) {
    case 'tap': return { tones: [tone({ type: 'sine', freq: 660, dur: ms(40), gain: 0.08, at: 0 })], noises: [] };
    case 'claw': return { tones: [], noises: [0, 1, 2].map((i) => ({ dur: ms(25), gain: 0.12, filter: 'bandpass' as const, freq: 2500, q: 4, at: i * ms(43) })) };
    case 'erase': return { tones: [], noises: [{ dur: ms(60), gain: 0.08, filter: 'lowpass', freq: 3000, endFreq: 500, at: 0 }] };
    case 'place': return { tones: [
      tone({ type: 'triangle', freq: 523, dur: ms(90), gain: 0.15, at: 0 }),
      tone({ type: 'triangle', freq: 784, dur: ms(90), gain: 0.15, at: ms(90) }),
      tone({ type: 'sine', freq: 110, dur: ms(80), gain: 0.15, at: 0 }),
    ], noises: [] };
    case 'puff': return {
      tones: [tone({ type: 'sine', freq: 140, endFreq: 70, dur: ms(350), gain: 0.25, at: 0 })],
      noises: [{ dur: ms(350), gain: 0.25, filter: 'lowpass', freq: 900, endFreq: 200, at: 0 }],
    };
    case 'hint': return { tones: [tone({ type: 'sine', freq: 880, endFreq: 1175, dur: ms(160), gain: 0.1, at: 0 })], noises: [] };
    case 'lineDone': return { tones: [659, 784, 988].map((f, i) => tone({ type: 'triangle', freq: f, dur: ms(70), gain: 0.1, at: i * ms(70) })), noises: [] };
    case 'win': return { tones: [523, 659, 784, 1047].map((f, i) => tone({ type: 'triangle', freq: f, dur: ms(110), gain: 0.18, at: i * ms(110) })), noises: [] };
    case 'flame': return { tones: [tone({ type: 'sine', freq: 784 * (1 + 0.25 * index), dur: ms(120), gain: 0.12, at: 0 })], noises: [] };
    case 'open': return { tones: [tone({ type: 'sine', freq: 420, dur: ms(30), gain: 0.05, at: 0 })], noises: [] };
    case 'close': return { tones: [tone({ type: 'sine', freq: 320, dur: ms(30), gain: 0.05, at: 0 })], noises: [] };
    case 'tick': return { tones: [tone({ type: 'square', freq: 880, dur: ms(50), gain: 0.08, at: 0 })], noises: [] };
    case 'go': return { tones: [tone({ type: 'square', freq: 1320, dur: ms(200), gain: 0.08, at: 0 })], noises: [] };
  }
}

function playTone(ctx: AudioContext, out: AudioNode, t: Tone): void {
  const start = ctx.currentTime + t.at;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = t.type;
  osc.frequency.setValueAtTime(t.freq, start);
  if (t.endFreq) osc.frequency.exponentialRampToValueAtTime(t.endFreq, start + t.dur);
  env.gain.setValueAtTime(t.gain, start);
  env.gain.exponentialRampToValueAtTime(0.0001, start + t.dur);
  osc.connect(env).connect(out);
  osc.start(start);
  osc.stop(start + t.dur + 0.02);
}

const noiseRandom = rng(hashString('game-noise')); // seeded, so a sound is the same on every device and in every test

function playNoise(ctx: AudioContext, out: AudioNode, n: Noise): void {
  const start = ctx.currentTime + n.at;
  const length = Math.max(1, Math.floor(ctx.sampleRate * n.dur));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = noiseRandom() * 2 - 1;
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = buffer;
  filter.type = n.filter;
  filter.frequency.setValueAtTime(n.freq, start);
  if (n.endFreq) filter.frequency.exponentialRampToValueAtTime(n.endFreq, start + n.dur);
  if (n.q) filter.Q.setValueAtTime(n.q, start);
  env.gain.setValueAtTime(n.gain, start);
  env.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
  src.connect(filter).connect(env).connect(out);
  src.start(start);
  src.stop(start + n.dur + 0.02);
}

interface AudioState {
  ctx: AudioContext | null;
  master: GainNode | null;
  enabled: boolean;
  volume: number;
  musicEnabled: boolean;
  musicVolume: number;
  /** The music's own volume control, wired straight to the output so the game sounds volume does not touch it. */
  musicBus: GainNode | null;
  manifest: SoundManifest;
  buffers: Map<string, AudioBuffer>;
  music: AudioBufferSourceNode | null;
  musicGain: GainNode | null;
  musicStarting: boolean;
}

type Fetcher = NonNullable<AudioOptions['fetchImpl']>;

function ensureContext(st: AudioState, make: () => AudioContext): void {
  if (!st.ctx) {
    try {
      st.ctx = make();
    } catch {
      return; // no audio engine here (an old browser, a test runner): the game stays silent
    }
    st.master = st.ctx.createGain();
    st.master.connect(st.ctx.destination);
    st.master.gain.value = st.volume;
    st.musicBus = st.ctx.createGain();
    st.musicBus.connect(st.ctx.destination);
    st.musicBus.gain.value = st.musicVolume;
  }
  wake(st.ctx);
}

/**
 * Asks a context that is not running to run. iOS leaves it 'suspended' until a resume() made inside a finished touch,
 * and puts it in 'interrupted' after a phone call or a trip to the background, so this is asked again on every
 * gesture and before every sound; a resume() outside a gesture is simply refused.
 */
function wake(ctx: AudioContext): void {
  if (ctx.state === 'running' || ctx.state === 'closed') return;
  try {
    void ctx.resume().catch(() => undefined);
  } catch {
    /* an old engine that throws instead of rejecting */
  }
}

async function bufferFor(st: AudioState, doFetch: Fetcher, url: string): Promise<AudioBuffer | null> {
  if (!st.ctx) return null;
  const cached = st.buffers.get(url);
  if (cached) return cached;
  try {
    const res = await doFetch(url);
    if (!res.ok) return null;
    const buf = await st.ctx.decodeAudioData(await res.arrayBuffer());
    st.buffers.set(url, buf);
    return buf;
  } catch {
    return null;
  }
}

function playSound(st: AudioState, doFetch: Fetcher, base: string, name: SoundName, index: number): boolean {
  const { ctx, master } = st;
  if (!st.enabled || !ctx || !master) return false;
  wake(ctx);
  const file = st.manifest.files?.[name];
  if (file) {
    // A recorded sound plays when it has loaded; if it cannot load (offline, first use), the synthesized one plays instead.
    void bufferFor(st, doFetch, base + file).then((buf) => {
      if (!st.ctx || !st.master || !st.enabled) return;
      if (!buf) return playRecipe(st.ctx, st.master, name, index);
      const src = st.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(st.master);
      src.start();
    });
    return true;
  }
  return playRecipe(ctx, master, name, index);
}

function playRecipe(ctx: AudioContext, master: GainNode, name: SoundName, index: number): boolean {
  const r = recipe(name, index);
  for (const t of r.tones) playTone(ctx, master, t);
  for (const n of r.noises) playNoise(ctx, master, n);
  return true;
}

const MUSIC_LEVEL = 0.4; // the music sits well under the sound effects
const [FADE_IN_S, FADE_OUT_S] = [1.5, 0.5];

async function startMusic(st: AudioState, doFetch: Fetcher, base: string): Promise<boolean> {
  if (!st.manifest.music || !st.musicEnabled || !st.ctx || !st.musicBus || st.music || st.musicStarting) return false;
  st.musicStarting = true;
  const buf = await bufferFor(st, doFetch, base + st.manifest.music);
  st.musicStarting = false;
  const { ctx, musicBus } = st;
  if (!buf || !ctx || !musicBus || !st.musicEnabled || st.music || (typeof document !== 'undefined' && document.hidden)) return false; // hidden while loading: starts when back
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(MUSIC_LEVEL, ctx.currentTime + FADE_IN_S);
  gain.connect(musicBus);
  st.music = ctx.createBufferSource();
  st.music.buffer = buf;
  st.music.loop = true;
  st.music.connect(gain);
  st.music.start();
  st.musicGain = gain;
  return true;
}

/** Fades the music out and stops it, and lets go of the decoded track (about 30 MB) until the music starts again. */
function stopMusicNow(st: AudioState): void {
  const { music, musicGain, ctx } = st;
  if (music?.buffer) for (const [url, buf] of st.buffers) if (buf === music.buffer) st.buffers.delete(url);
  st.music = null;
  st.musicGain = null;
  if (!music) return;
  if (ctx && musicGain) {
    musicGain.gain.cancelScheduledValues(ctx.currentTime);
    musicGain.gain.setValueAtTime(musicGain.gain.value, ctx.currentTime);
    musicGain.gain.linearRampToValueAtTime(0, ctx.currentTime + FADE_OUT_S);
    music.stop(ctx.currentTime + FADE_OUT_S + 0.05);
  } else music.stop();
}

export function createAudio(o: AudioOptions = {}): GameAudio {
  const base = o.base ?? 'sounds/';
  const doFetch: Fetcher = o.fetchImpl ?? ((url: string) => fetch(url));
  const st: AudioState = { ctx: null, master: null, enabled: true, volume: 1, musicEnabled: true, musicVolume: 1, musicBus: null, manifest: {}, buffers: new Map(), music: null, musicGain: null, musicStarting: false };
  const stopMusic = (): void => stopMusicNow(st);
  const api: GameAudio = {
    unlock: () => ensureContext(st, o.createContext ?? ((): AudioContext => new AudioContext())),
    play: (name, index = 0) => playSound(st, doFetch, base, name, index),
    setEnabled: (on) => void (st.enabled = on),
    setMusicEnabled(on) {
      st.musicEnabled = on;
      if (!on) stopMusic();
    },
    setMusicVolume(v) {
      st.musicVolume = Math.max(0, Math.min(1, v));
      if (st.musicBus) st.musicBus.gain.value = st.musicVolume;
    },
    setVolume(v) {
      st.volume = Math.max(0, Math.min(1, v));
      if (st.master) st.master.gain.value = st.volume;
    },
    async loadManifest() {
      try {
        const res = await doFetch(base + 'manifest.json');
        if (!res.ok) return false;
        st.manifest = (await res.json()) as SoundManifest;
        return true;
      } catch {
        return false;
      }
    },
    startMusic: async () => {
      if (!st.manifest.music) await api.loadManifest();
      return startMusic(st, doFetch, base);
    },
    stopMusic,
    isEnabled: () => st.enabled, isMusicEnabled: () => st.musicEnabled,
    musicOutput: () => (st.ctx && st.musicBus ? { ctx: st.ctx, bus: st.musicBus } : null),
  };
  return api;
}

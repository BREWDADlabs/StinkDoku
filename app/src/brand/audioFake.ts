// A fake Web Audio context for the sound tests (not shipped: only tests import it).
import { createAudio } from './audio';

interface Param {
  values: [number, number][];
  ramps: [number, number][];
  value: number;
  setValueAtTime(v: number, t: number): void;
  exponentialRampToValueAtTime(v: number, t: number): void;
  linearRampToValueAtTime(v: number, t: number): void;
  cancelScheduledValues(t: number): void;
}
const param = (): Param => ({
  values: [],
  ramps: [],
  value: 0,
  setValueAtTime(v, t) { this.values.push([v, t]); },
  exponentialRampToValueAtTime(v, t) { this.ramps.push([v, t]); },
  linearRampToValueAtTime(v, t) { this.ramps.push([v, t]); },
  cancelScheduledValues() {},
});

interface Source { kind: 'osc' | 'noise' | 'file'; type?: string; frequency?: Param; startedAt?: number[]; started?: boolean; loop?: boolean; filter?: Filter }
interface Filter { type: string; frequency: Param; Q: Param }

/** A fake AudioContext that records what is scheduled. */
export function fakeContext() {
  const sources: Source[] = [];
  const filters: Filter[] = [];
  const gains: { gain: Param }[] = [];
  const log = { resumed: 0, created: 0 };
  const ctx = {
    currentTime: 10,
    sampleRate: 1000,
    state: 'suspended',
    destination: {},
    resume() { log.resumed++; this.state = 'running'; return Promise.resolve(); },
    createGain() { const g = { gain: param(), connect: (n: unknown) => n }; gains.push(g); return g; },
    createOscillator() {
      const o: Source & { start(t: number): void; stop(): void; connect(n: unknown): unknown } = {
        kind: 'osc', frequency: param(), startedAt: [],
        start(t) { this.startedAt?.push(t); this.started = true; }, stop() {}, connect: (n) => n,
      };
      sources.push(o);
      return o;
    },
    createBiquadFilter() { const f: Filter & { connect(n: unknown): unknown } = { type: '', frequency: param(), Q: param(), connect: (n) => n }; filters.push(f); return f; },
    createBuffer(_c: number, length: number) { return { getChannelData: () => new Float32Array(length) }; },
    createBufferSource() {
      const s: Source & { start(t?: number): void; stop(): void; connect(n: unknown): unknown; buffer?: unknown } = {
        kind: 'noise', startedAt: [], start(t) { this.startedAt?.push(t ?? 0); this.started = true; }, stop() {}, connect: (n) => n,
      };
      sources.push(s);
      return s;
    },
    decodeAudioData: async () => ({ decoded: true }),
  };
  log.created++;
  return { ctx: ctx as unknown as AudioContext, sources, filters, gains, log };
}

export function audioWith() {
  const f = fakeContext();
  const audio = createAudio({ createContext: () => f.ctx, fetchImpl: async () => ({ ok: false, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }) });
  return { audio, ...f };
}


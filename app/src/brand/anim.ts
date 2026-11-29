// Dragon sprite animations. One sprite sheet per clip; `seq` (frame + hold in ms) is the real timing. Dragon
// components ask the animator which frame to show. Idle and sleep are ONE frame each, moved by CSS (dragon.css: breathing), so a
// board of resting dragons asks for no frames. A dragon subscribes to the shared ticker only while a frame clip
// plays; the ticker asks for frames only while someone is subscribed, the tab is visible and motion is allowed.
// Moments: idle and sleep (one frame, CSS), placed (once), puff + cloud (once, wrong move), cheer (loop, the win), blink
// (once, now and then while a dragon rests; Dragon.tsx schedules it, animBlink.ts). Each clip's own frame count is in anim.json (`frames`).
import {
  ANIM_BASE, WIN_CLIPS, WIN_FX, WIN_SLOT, winSlotsOf, slotsWith,
  fadeIn,
  frameAt,
  framePos,
  onceAt,
  restFrame,
  slotKey,
  type AnimData,
  type Clip,
} from './animMath';
import { STAGE_STEP, slotsOfKeys } from './artSlots';
import { ownAnim } from './dragons';
import { createTicker } from './animTicker';

const CORE = ['idle', 'placed', 'sleep', 'stink-puff', 'stink-puff-cloud'];
const WIN = [...WIN_CLIPS, WIN_FX];

/** `clip:<name>` plays any library move (think, surprised, wave, ...) from the moment the state is set; a one-time move ends back on idle. */
export type DragonState = 'idle' | 'placed' | 'puff' | 'sleep' | 'cheer' | `clip:${string}`;

/** One drawn sprite layer: the sheet URL and the CSS size and position that show one frame. */
export interface Layer {
  src: string;
  size: string;
  pos: string;
  origin?: string;
}

export interface FrameView {
  clip: string;
  body: Layer;
  cloud: Layer | null;
  /** True for a frame clip (it needs the ticker); false for the idle or sleep still, which CSS moves. */
  live: boolean;
  /** Opacity of a frame clip over the resting dragon: 0 to 1 as it starts, back to 0 after its last frame. */
  mix: number;
}

export interface AnimatorOptions {
  base?: string;
  fetchImpl?: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
  now?: () => number;
  reducedMotion?: () => boolean;
  isHidden?: () => boolean;
  /** True when idle dragons should sleep (the game says when: its `asleep` state asks for 'sleep'). */
  isSleepy?: () => boolean;
  requestFrame?: (cb: () => void) => number;
  cancelFrame?: (id: number) => void;
  /** Decodes a sprite sheet; resolves true when it is ready. Replaced in tests. */
  decode?: (src: string) => Promise<boolean>;
}

export interface Animator {
  load(): Promise<boolean>;
  has(slot: number, clip: string): boolean;
  want(slot: number, clip: string): Promise<boolean>;
  canAnimate(slot: number): boolean;
  /** True when every win clip (cheer, fly-in, sit-down, kick fx) of this dragon (green by default) has decoded and motion is allowed. */
  canWin(slot?: number): boolean;
  /** The dragons that have their own win clips in the loaded anim.json (green alone when no data says otherwise). */
  winSlots(): number[];
  /** The dragons that have this library move (empty until the data loads). */
  slotsWith(clip: string): number[];
  /** Starts loading this dragon's win clips (and the shared kick effect); resolves true when they are all ready. */
  wantWin(slot: number): Promise<boolean>;
  /** A win clip of this dragon; the kick effect is shared, so a dragon without its own uses green's. */
  winClip(slot: number, name: string): Clip | undefined;
  clipOf(slot: number, name: string): Clip | undefined;
  /** What a dragon shows now, or null to show its still picture (reduced motion, not loaded). */
  view(slot: number, state: DragonState, startedAt: number | null, offset: number): FrameView | null;
  /** The one frame a resting dragon shows ('idle' or 'sleep'), or null when its sheet is not ready or motion is reduced. */
  rest(slot: number, name: 'idle' | 'sleep'): Layer | null;
  /** True while no frame should be shown or scheduled: Reduce motion is on or the app is in the background. */
  paused(): boolean;
  subscribe(fn: (t: number) => void): () => void;
  wake(): void;
  stop(): void;
  state(): { ticking: boolean; subscribers: number; ready: string[] };
}

/** A stable per-cell start offset (ms) so a row of dragons does not breathe in step. */
export const idleOffset = (index: number): number => Math.floor(((index * 2654435761) >>> 0) % 3280);

// Kept so the browser does not discard a decoded sheet (a sheet decoded again on first use showed a blank frame).
const kept: HTMLImageElement[] = [];
const decodeImage = (src: string): Promise<boolean> =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      kept.push(img);
      (img.decode ? img.decode().catch(() => undefined) : Promise.resolve()).then(() => resolve(true));
    };
    img.onerror = () => resolve(false);
    img.src = src;
  });

interface Sheets {
  data(): AnimData | null;
  load(): Promise<boolean>;
  want(slot: number, name: string): Promise<boolean>;
  has(slot: number, name: string): boolean;
  clipOf(slot: number, name: string): Clip | undefined;
  ready(): string[];
}

type Fetcher = NonNullable<AnimatorOptions['fetchImpl']>;

/** Loads anim.json and decodes the sprite sheets, remembering which are ready. */
function createSheets(base: string, fetchImpl: Fetcher, decode: (src: string) => Promise<boolean>): Sheets {
  let data: AnimData | null = null;
  let fetching: Promise<boolean> | null = null;
  const ready = new Set<string>();
  const loading = new Map<string, Promise<boolean>>();
  const keyOf = (slot: number, name: string): string => slotKey(slot) + '/' + name;
  const clipOf = (slot: number, name: string): Clip | undefined => data?.slots[slotKey(slot)]?.clips[name];

  function want(slot: number, name: string): Promise<boolean> {
    // Asked for while anim.json is still on its way: wait for it, so a dragon shown that early still gets its sheets.
    if (!data && fetching) return fetching.then((ok) => (ok ? want(slot, name) : false));
    const clip = clipOf(slot, name);
    const key = keyOf(slot, name);
    if (!clip || ready.has(key)) return Promise.resolve(Boolean(clip));
    let p = loading.get(key);
    if (!p) {
      p = decode(base + clip.img).then((ok) => {
        if (ok) ready.add(key);
        loading.delete(key);
        return ok;
      });
      loading.set(key, p);
    }
    return p;
  }

  async function fetchData(): Promise<boolean> {
    try {
      const res = await fetchImpl(base + 'anim.json');
      if (res.ok) data = ownAnim((await res.json()) as AnimData); // an older cached copy can name a dragon that is gone
    } catch {
      // offline or a broken file: the stills stay
    }
    return data !== null;
  }

  async function load(): Promise<boolean> {
    fetching = fetchData();
    if (!(await fetching) || !data) return false;
    const slots = slotsOfKeys(Object.keys(data.slots)).filter((n) => n < STAGE_STEP); // young stages load when first shown
    // Idle first (the board needs it), then the rest of the core set in the background.
    await Promise.all(slots.map((s) => want(s, 'idle')));
    setTimeout(() => {
      for (const s of slots) for (const c of CORE) if (c !== 'idle') void want(s, c);
      for (const c of WIN) void want(WIN_SLOT, c);
    }, 800);
    return true;
  }

  return { data: () => data, load, want, has: (slot, name) => ready.has(keyOf(slot, name)), clipOf, ready: () => [...ready] };
}

/** The clip and frame chosen for a dragon, before it is turned into drawable layers. */
interface Picked {
  name: string;
  f: number;
  live: boolean;
  mix: number;
  /** For a clip that plays once: ms since it started. */
  since?: number;
}

/** The clip a state plays frame by frame ('' for idle and sleep, which rest on one frame). */
const moveOf = (state: DragonState): string =>
  state.startsWith('clip:') ? state.slice(5) : state === 'puff' ? 'stink-puff' : state === 'placed' || state === 'cheer' ? state : '';

/**
 * Which clip and frame a dragon shows at time t (null when its sheet is not ready: show the still). A clip whose sheet
 * has not decoded never starts: the dragon rests until it has.
 */
function pickFrame(sheets: Sheets, slot: number, state: DragonState, startedAt: number | null, off: number, t: number, sleepy: boolean): Picked | null {
  const ready = (name: string): Clip | undefined => (sheets.has(slot, name) ? sheets.clipOf(slot, name) : undefined);
  const since = startedAt === null ? null : t - startedAt;
  const move = (name: string): Picked | null => {
    const clip = ready(name);
    if (!clip) return null;
    if (clip.loop) return { name, f: frameAt(clip, t + off) ?? 0, live: true, mix: since === null ? 1 : fadeIn(since) };
    const at = since === null ? null : onceAt(clip, since);
    return at && { name, live: true, since: since as number, ...at };
  };
  const rest = (name: string): Picked | null => {
    const clip = ready(name);
    return clip ? { name, f: restFrame(name, clip), live: false, mix: 1 } : null;
  };
  const name = moveOf(state);
  const moving = name ? move(name) : null;
  if (moving) return moving;
  const asleep = state === 'sleep' || (state === 'idle' && sleepy);
  return (asleep ? rest('sleep') : null) ?? rest('idle');
}

/**
 * The cloud's frame while a puff plays (null: no cloud now). The cloud keeps its own timing from `startMs` after the puff
 * starts, so a puff and its cloud may have different frame counts. A cloud that lasts as long as the puff holds its last
 * frame while the puff fades out, as before.
 */
function cloudFrame(cloud: Clip, puff: Clip, p: Picked): number | null {
  if (p.since === undefined) return p.f;
  const t = p.since - (cloud.startMs ?? 0);
  if (t < 0) return null;
  const f = frameAt(cloud, t);
  if (f !== null) return f;
  const cloudEnd = (cloud.startMs ?? 0) + (cloud.ms || cloud.seq.reduce((a, s) => a + s[1], 0));
  const puffEnd = puff.ms || puff.seq.reduce((a, s) => a + s[1], 0);
  return cloudEnd >= puffEnd ? (cloud.seq[cloud.seq.length - 1]?.[0] ?? null) : null;
}

/** The drawable layers of a chosen frame; a wrong-move puff also gets its cloud layer when that sheet is ready. */
function toView(sheets: Sheets, base: string, slot: number, p: Picked): FrameView {
  const layer = (clip: Clip, f: number): Layer => ({ src: base + clip.img, ...framePos(clip, f) });
  const clip = sheets.clipOf(slot, p.name) as Clip;
  const cloudClip = p.name === 'stink-puff' && sheets.has(slot, 'stink-puff-cloud') ? sheets.clipOf(slot, 'stink-puff-cloud') : undefined;
  let cloud: Layer | null = null;
  const cf = cloudClip ? cloudFrame(cloudClip, clip, p) : null;
  if (cloudClip && cf !== null) {
    const [ox, oy] = cloudClip.cloudOrigin ?? clip.cloudOrigin ?? [(160 * clip.cell) / 512, (452 * clip.cell) / 512];
    cloud = { ...layer(cloudClip, cf), origin: `${(ox / clip.cell) * 100}% ${(oy / clip.cell) * 100}%` };
  }
  return { clip: p.name, body: layer(clip, p.f), cloud, live: p.live, mix: p.mix };
}

export function createAnimator(o: AnimatorOptions = {}): Animator {
  const base = o.base ?? ANIM_BASE;
  const now = o.now ?? ((): number => performance.now());
  const reduced = o.reducedMotion ?? ((): boolean => false);
  const sleepy = o.isSleepy ?? ((): boolean => false);
  const sheets = createSheets(base, o.fetchImpl ?? ((url: string) => fetch(url)), o.decode ?? decodeImage);
  const ticker = createTicker({
    reduced,
    hidden: o.isHidden ?? ((): boolean => false),
    now,
    requestFrame: o.requestFrame ?? ((cb: () => void): number => globalThis.requestAnimationFrame(cb)),
    cancelFrame: o.cancelFrame ?? ((id: number): void => globalThis.cancelAnimationFrame(id)),
  });
  const fxOwner = (slot: number): number => (sheets.clipOf(slot, WIN_FX) ? slot : WIN_SLOT);
  return {
    load: sheets.load,
    has: sheets.has,
    want: sheets.want,
    canAnimate: (slot) => sheets.has(slot, 'idle'),
    canWin: (slot = WIN_SLOT) => !reduced() && WIN_CLIPS.every((c) => sheets.has(slot, c)) && sheets.has(fxOwner(slot), WIN_FX),
    winSlots: () => winSlotsOf(sheets.data()),
    slotsWith: (clip) => slotsWith(sheets.data(), clip),
    wantWin: async (slot) => (await Promise.all([...WIN_CLIPS.map((c) => sheets.want(slot, c)), sheets.want(fxOwner(slot), WIN_FX)])).every(Boolean),
    winClip: (slot, name) => sheets.clipOf(name === WIN_FX ? fxOwner(slot) : slot, name),
    clipOf: sheets.clipOf,
    view(slot, state, startedAt, offset) {
      if (reduced() || !sheets.data()) return null;
      const picked = pickFrame(sheets, slot, state, startedAt, offset, now(), sleepy());
      return picked ? toView(sheets, base, slot, picked) : null;
    },
    rest(slot, name) {
      const clip = sheets.has(slot, name) ? sheets.clipOf(slot, name) : undefined;
      return clip && !reduced() ? { src: base + clip.img, ...framePos(clip, restFrame(name, clip)) } : null;
    },
    paused: () => reduced() || (o.isHidden ?? ((): boolean => false))(),
    subscribe: ticker.subscribe,
    wake: ticker.wake,
    stop: ticker.stop,
    state: () => ({ ...ticker.state(), ready: sheets.ready() }),
  };
}

let shared: Animator | null = null;

/** The one animator the whole app shares. It loads on first use and follows reduced motion and tab visibility. */
export function sharedAnimator(): Animator {
  if (shared) return shared;
  const motion = (): string => document.documentElement.dataset.motion ?? 'system';
  const a = createAnimator({
    reducedMotion: () => motion() === 'reduce' || (motion() !== 'full' && matchMedia('(prefers-reduced-motion: reduce)').matches),
    isHidden: () => document.hidden,
  });
  document.addEventListener('visibilitychange', () => a.wake());
  void a.load();
  shared = a;
  return a;
}

/** For tests: replace or clear the shared animator. */
export function setSharedAnimator(a: Animator | null): void {
  shared = a;
}

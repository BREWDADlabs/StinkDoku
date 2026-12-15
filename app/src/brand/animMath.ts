// Pure animation math: frame timing, sheet positions and the win-sequence layout. No DOM.
// The sprite sheets and the clip data (anim.json) are in app/static/art/anim.
import { STAGE_STEP, artKey, slotsOfKeys } from './artSlots';

export const ANIM_BASE = 'art/anim/';
/** With no play for this long a dragon yawns once (a line under the board); at SLEEP_AFTER_MS the dragons fall asleep. */
export const YAWN_AFTER_MS = 45000;
export const SLEEP_AFTER_MS = 120000; // 2 minutes without board play (the game's clock counts it: store/runtime.ts)
export const WIN_SLOT = 2; // palette slot (0-based) = dragon 03, the green main character
export const WIN_CLIPS = ['cheer', 'sit-down', 'fly-in'] as const; // a dragon's own win clips; kick-impact-fx is shared
export const WIN_FX = 'kick-impact-fx';
export const WIN_SCALE = 1.7; // win dragon height in board cells (its toe lands at mid-tile)

/** One sprite-sheet clip. `seq` is [frame, hold ms] pairs; holds and repeats are part of the timing. */
export interface Clip {
  img: string;
  cols: number;
  rows: number;
  /** This clip's own number of frames (a dragon may have more than the usual 8). Absent in older data: cols x rows then. */
  frames?: number;
  cell: number;
  seq: [number, number][];
  loop: boolean;
  ms: number;
  anchor: [number, number];
  cloudOrigin?: [number, number];
  /** The stink cloud only: ms after the puff starts that the cloud starts (0 when absent). The cloud keeps its own timing. */
  startMs?: number;
  impactFrame?: number;
  impactPoint?: [number, number];
  /** Named frame ranges (0-based, inclusive); the fly-in has `flight` and `land`. */
  tags?: { name: string; from: number; to: number }[];
}

export interface AnimData {
  version: number;
  cell: number;
  winCell: number;
  slots: Record<string, { body: string; clips: Record<string, Clip> }>;
}

/** How many frames a clip has: its own count from anim.json (older data: every cell of the sheet). */
export const frameCount = (clip: Pick<Clip, 'frames' | 'cols' | 'rows'>): number => clip.frames ?? clip.cols * clip.rows;

/** A young dragon's slot: palette slot 0..8 and stage 2 (hatchling), 3 (young) or 4 (teen). Stage 5 and above is the adult, slot 0..8. */
export const stageSlot = (slot: number, stage: number): number => (stage >= 2 && stage <= 4 ? (slot | 0) + STAGE_STEP * (stage - 1) : slot | 0);

/** The two-digit anim.json key of a slot: its ART slot, the palette slot + 1 (artSlots.ts): 0 -> '01', 7 -> '08'. */
export const slotKey = artKey;

type Timed = Pick<Clip, 'seq'> & Partial<Pick<Clip, 'loop' | 'ms'>>;

const clipMs = (clip: Timed): number => clip.ms || clip.seq.reduce((a, s) => a + s[1], 0);

/** Frame index to show `t` ms into a clip, or null once a non-looping clip has finished. */
export function frameAt(clip: Timed, t: number): number | null {
  const seq = clip.seq;
  if (!seq || !seq.length) return null;
  const total = clipMs(clip);
  if (clip.loop) t = ((t % total) + total) % total;
  else if (t >= total) return null;
  else if (t < 0) t = 0;
  let acc = 0;
  for (const [f, ms] of seq) {
    acc += ms;
    if (t < acc) return f;
  }
  return (seq[seq.length - 1] as [number, number])[0];
}

/** How a frame clip fades over the resting dragon (ms), so the change of pose does not pop. */
export const BLEND_MS = 90;

/** Opacity of a clip `t` ms after it started: 0 up to 1 over BLEND_MS. */
export const fadeIn = (t: number): number => Math.min(1, Math.max(0, t) / BLEND_MS);

/**
 * A one-time clip `t` ms in: its frame and its opacity over the resting dragon. It fades in as it starts, and after
 * its last frame it holds that frame while it fades out. Null once it has gone.
 */
export function onceAt(clip: Timed, t: number): { f: number; mix: number } | null {
  const total = clipMs(clip);
  const last = clip.seq[clip.seq.length - 1];
  if (!last || t >= total + BLEND_MS) return null;
  return { f: frameAt(clip, t) ?? last[0], mix: t < total ? fadeIn(t) : 1 - (t - total) / BLEND_MS };
}

/**
 * The one frame a resting dragon shows; CSS breathing moves it (dragon.css). Idle: the first frame of the clip, which
 * is the dragon's still pose. Sleep: the frame the clip rests on longest (the first of them when several tie).
 */
export function restFrame(name: string, clip: Pick<Clip, 'seq'>): number {
  const first = clip.seq[0]?.[0] ?? 0;
  if (name !== 'sleep') return first;
  const held = new Map<number, number>();
  for (const [f, ms] of clip.seq) held.set(f, (held.get(f) ?? 0) + ms);
  let best = first;
  for (const [f, ms] of held) if (ms > (held.get(best) ?? 0)) best = f;
  return best;
}

/** Time (ms) at which the first sequence step that shows frame `f` starts; -1 if it never shows. */
export function stepOfFrame(clip: Pick<Clip, 'seq'>, f: number): number {
  let acc = 0;
  for (const [fr, ms] of clip.seq) {
    if (fr === f) return acc;
    acc += ms;
  }
  return -1;
}

/** background-size / background-position for frame `f` of a clip's sheet. */
export function framePos(clip: Pick<Clip, 'cols' | 'rows'>, f: number): { size: string; pos: string } {
  const col = f % clip.cols;
  const row = Math.floor(f / clip.cols);
  const x = clip.cols > 1 ? (col / (clip.cols - 1)) * 100 : 0;
  const y = clip.rows > 1 ? (row / (clip.rows - 1)) * 100 : 0;
  return { size: `${clip.cols * 100}% ${clip.rows * 100}%`, pos: `${x}% ${y}%` };
}

/** The fly-in's first landing frame (0-based): its `land` tag, else the impact frame; -1 when the data has neither. */
export function landFrame(fly: Pick<Clip, 'impactFrame' | 'tags'>): number {
  return fly.tags?.find((t) => t.name === 'land')?.from ?? fly.impactFrame ?? -1;
}

/** Win-sequence timeline (ms from the start): cheer, then fly in and land beside the target; the impact starts the picture. */
export function winTimeline(
  cheer: Pick<Clip, 'ms'>,
  fly: Pick<Clip, 'seq' | 'ms' | 'impactFrame' | 'tags'>,
): { flyStart: number; land: number; impact: number; flyEnd: number; travel: number } {
  const flyStart = cheer.ms;
  const land = stepOfFrame(fly, landFrame(fly)); // first landing frame (from the data): the travel across the board ends here
  const impact = stepOfFrame(fly, fly.impactFrame ?? -1);
  return { flyStart, land, impact: flyStart + impact, flyEnd: flyStart + fly.ms, travel: land < 0 ? fly.ms : land };
}

/** Where the win dragon's box sits (top-left, px) given its size S, the impact point, the cell size and the target tile. */
export function winPlacement(
  S: number,
  impactPoint: [number, number],
  cell: number,
  tile: { right: number; top: number; height: number },
): { left: number; top: number; impactX: number; impactY: number } {
  const fx = (impactPoint[0] / cell) * S;
  const fy = (impactPoint[1] / cell) * S;
  return { left: tile.right - fx, top: tile.top + tile.height / 2 - fy, impactX: tile.right, impactY: tile.top + tile.height / 2 };
}

/**
 * Where green cheers and which tile it kicks, so the big win dragon does not stand on a board dragon.
 * The cheer covers two rows of the first two columns; the landing covers two rows of the two columns right of the target.
 */
export function pickWinSpots(
  n: number,
  dragons: number[] = [],
  random: () => number = Math.random,
): { cheerRow: number; target: number } {
  const has = new Set(dragons);
  const at = (r: number, c: number): number => (r >= 0 && c >= 0 && r < n && c < n && has.has(r * n + c) ? 1 : 0);
  let cheerRow = n - 1;
  let best = Infinity;
  for (let r = n - 1; r >= 1; r--) {
    // ties keep the lowest row
    const cost = 2 * (at(r, 0) + at(r - 1, 0)) + at(r, 1) + at(r - 1, 1);
    if (cost < best) {
      best = cost;
      cheerRow = r;
    }
  }
  const maxCol = Math.max(0, n - 3); // leaves two columns to the right for the landing
  let pool: number[] = [];
  let low = Infinity;
  for (let r = Math.min(1, n - 1); r < n; r++) {
    for (let c = 0; c <= maxCol; c++) {
      if (at(r, c)) continue; // never kick a tile a dragon sits on
      const cost = at(r, c + 1) + at(r - 1, c + 1) + at(r, c + 2) + at(r - 1, c + 2);
      if (cost < low) {
        low = cost;
        pool = [];
      }
      if (cost === low) pool.push(r * n + c);
    }
  }
  if (!pool.length) pool = [Math.min(1, n - 1) * n];
  return { cheerRow, target: pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] as number };
}

/** The dragons (0-based slots) that have a library move such as wave or sad, in slot order. Empty before the data loads. */
export function slotsWith(data: Pick<AnimData, 'slots'> | null, clip: string): number[] {
  if (!data) return [];
  return slotsOfKeys(Object.keys(data.slots).filter((k) => Boolean(data.slots[k]?.clips[clip])));
}

/**
 * The dragons (0-based slots) that have their own cheer, sit-down and fly-in clips in the anim.json data, in slot
 * order. Green alone (WIN_SLOT) before the data loads or when no dragon has all three.
 */
export function winSlotsOf(data: Pick<AnimData, 'slots'> | null): number[] {
  if (!data) return [WIN_SLOT];
  const out = slotsOfKeys(Object.keys(data.slots).filter((k) => WIN_CLIPS.every((c) => Boolean(data.slots[k]?.clips[c]))));
  return out.length ? out : [WIN_SLOT];
}

/**
 * Which dragon does the ceremony on this level: the same dragon every time a level is won (so a replay of the level shows
 * the same performer), a different one on different levels. Slots that the board has a dragon of come first, so the
 * performer is usually one of the player's own dragons taking its place.
 */
export function pickWinSlot(slots: readonly number[], level: number | null, onBoard: readonly number[] = []): number {
  const pool = slots.length ? slots : [WIN_SLOT];
  const preferred = pool.filter((s) => onBoard.includes(s));
  const from = preferred.length ? preferred : pool;
  const key = level !== null && Number.isInteger(level) && level >= 0 ? level : 0;
  return from[key % from.length] as number;
}

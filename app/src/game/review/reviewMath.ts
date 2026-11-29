// Pure maths for the animation review page: an exact frame stepper over a clip's `seq` (one step = one [frame, hold ms]
// pair), the facts shown about a clip, and the order the page walks through clips and dragons. No DOM.
import { framePos, slotKey, type AnimData, type Clip } from '../../brand/animMath';
import { STAGE_STEP, slotsOfKeys } from '../../brand/artSlots';
import { VOICES } from '../../brand/voices';

type Seq = Pick<Clip, 'seq'>;

/** Where playback is: the step in `seq`, the ms already spent in that step, and whether a play-once run has ended. */
export interface Pos {
  step: number;
  into: number;
  done: boolean;
}
export const START: Pos = { step: 0, into: 0, done: false };
export const SPEEDS = [1, 0.5, 0.25] as const;
/** How see-through the layers under the current frame are (onion skin and the still). */
export const UNDER_OPACITY = 0.35;

const hold = (clip: Seq, step: number): number => Math.max(0, clip.seq[step]?.[1] ?? 0);
const lastStep = (clip: Seq): number => Math.max(0, clip.seq.length - 1);
const clampStep = (clip: Seq, step: number): number => Math.min(lastStep(clip), Math.max(0, step | 0));

/** The length of a clip in ms: the sum of its holds. */
export const seqMs = (clip: Seq): number => clip.seq.reduce((a, s) => a + Math.max(0, s[1]), 0);

/** Moves playback on by `dt` ms (already scaled by the speed). A looping run wraps; a play-once run stops on the last step. */
export function advance(clip: Seq, pos: Pos, dt: number, loop: boolean): Pos {
  const total = seqMs(clip);
  if (total <= 0 || pos.done || !(dt > 0)) return pos;
  let step = clampStep(clip, pos.step);
  let into = pos.into + dt;
  if (loop) into %= total; // whole laps end where they began, so a long gap never walks the sequence more than once
  while (into >= hold(clip, step)) {
    if (step === lastStep(clip) && !loop) return { step, into: 0, done: true };
    into -= hold(clip, step);
    step = step === lastStep(clip) ? 0 : step + 1;
  }
  return { step, into, done: false };
}

/** One step back or forward, at the start of that step. Wraps when looping, otherwise stops at the ends. */
export function stepBy(clip: Seq, pos: Pos, dir: 1 | -1, loop: boolean): Pos {
  const n = clip.seq.length;
  if (!n) return START;
  const raw = clampStep(clip, pos.step) + dir;
  const step = loop ? (raw + n) % n : clampStep(clip, raw);
  return { step, into: 0, done: false };
}

/** The sheet frame shown at a position. */
export const frameOf = (clip: Seq, pos: Pos): number => clip.seq[clampStep(clip, pos.step)]?.[0] ?? 0;

/** The sheet frame of the step before this one (the onion skin), or null on the first step of a play-once run. */
export function ghostFrame(clip: Seq, pos: Pos, loop: boolean): number | null {
  const step = clampStep(clip, pos.step);
  if (!clip.seq.length || (step === 0 && !loop)) return null;
  return clip.seq[step === 0 ? lastStep(clip) : step - 1]?.[0] ?? null;
}

/** The still pose: the first idle frame. */
export const stillFrame = (idle: Seq): number => idle.seq[0]?.[0] ?? 0;

/** The frame a small grid tile shows at time `t`: the clip on repeat, a play-once clip resting on its last frame for `rest` ms. */
export function tileFrame(clip: Pick<Clip, 'seq' | 'loop'>, t: number, rest = 600): number {
  const total = seqMs(clip);
  if (total <= 0) return clip.seq[0]?.[0] ?? 0;
  const cycle = total + (clip.loop ? 0 : rest);
  let u = ((t % cycle) + cycle) % cycle;
  for (const [f, ms] of clip.seq) {
    if (u < ms) return f;
    u -= ms;
  }
  return clip.seq[lastStep(clip)]?.[0] ?? 0;
}

export interface Facts {
  /** Steps in the sequence (a frame may be shown more than once). */
  steps: number;
  /** Different sheet frames the sequence uses. */
  frames: number;
  /** Cells in the sheet (cols x rows). */
  cells: number;
  /** Average steps per second. */
  fps: number;
  /** The length the game plays (the clip's `ms`, else the sum of the holds). */
  ms: number;
  /** The sum of the holds; differs from `ms` only when the data disagrees with itself. */
  seqMs: number;
  loop: boolean;
  cell: number;
}

export function factsOf(clip: Clip): Facts {
  const sum = seqMs(clip);
  const ms = clip.ms || sum;
  return { steps: clip.seq.length, frames: new Set(clip.seq.map((s) => s[0])).size, cells: clip.cols * clip.rows, fps: ms > 0 ? (clip.seq.length * 1000) / ms : 0, ms, seqMs: sum, loop: clip.loop, cell: clip.cell };
}

/** The dragons in the data, as 0-based slots in slot order (keys that are no dragon are left out). */
export const slotList = (data: Pick<AnimData, 'slots'>): number[] => slotsOfKeys(Object.keys(data.slots));

/** The clips a dragon has, in the order the data lists them. */
export const clipNames = (data: Pick<AnimData, 'slots'>, slot: number): string[] => Object.keys(data.slots[slotKey(slot)]?.clips ?? {});

const STAGES = ['', ' (hatchling)', ' (young)', ' (teen)'];
/** A dragon's number and name: "03 Theodore", "13 Theodore (hatchling)": the art number, then the name. Slots 10 and up are the young stages of slot % 10. */
export function slotLabel(slot: number): string {
  const name = VOICES[slot % STAGE_STEP]?.name ?? 'Dragon';
  const stage = Math.floor(slot / STAGE_STEP);
  return `${slotKey(slot)} ${name}${STAGES[stage] ?? ` (stage ${stage + 1})`}`;
}

export interface Target {
  slot: number;
  clip: string;
}

/** The first clip of the dragon after (or before) this one, going round at the ends. */
export function nextDragon(data: Pick<AnimData, 'slots'>, slot: number, dir: 1 | -1 = 1): Target {
  const slots = slotList(data);
  if (!slots.length) return { slot, clip: '' };
  const next = slots[(Math.max(0, slots.indexOf(slot)) + dir + slots.length) % slots.length] as number;
  return { slot: next, clip: clipNames(data, next)[0] ?? '' };
}

/** The clip after (or before) this one; past a dragon's last clip it moves to the next dragon, so "next" visits everything. */
export function nextClip(data: Pick<AnimData, 'slots'>, at: Target, dir: 1 | -1 = 1): Target {
  const names = clipNames(data, at.slot);
  const i = names.indexOf(at.clip) + dir;
  if (i >= 0 && i < names.length) return { slot: at.slot, clip: names[i] as string };
  const other = nextDragon(data, at.slot, dir);
  const theirs = clipNames(data, other.slot);
  return { slot: other.slot, clip: (dir === 1 ? theirs[0] : theirs[theirs.length - 1]) ?? '' };
}

/** How many clips there are in all, and which one this is (1-based), for "12 of 163". */
export function progress(data: Pick<AnimData, 'slots'>, at: Target): { index: number; total: number } {
  let index = 0;
  let total = 0;
  for (const slot of slotList(data)) {
    const names = clipNames(data, slot);
    if (slot === at.slot) index = total + names.indexOf(at.clip) + 1;
    total += names.length;
  }
  return { index, total };
}

/** The CSS that shows frame `f` of a clip's sheet as a background. */
export function layerStyle(base: string, clip: Pick<Clip, 'img' | 'cols' | 'rows'>, f: number): { backgroundImage: string; backgroundSize: string; backgroundPosition: string } {
  const { size, pos } = framePos(clip, f);
  return { backgroundImage: `url("${base}${clip.img}")`, backgroundSize: size, backgroundPosition: pos };
}

/**
 * Where the still sits under a clip, in percent of the clip's box. Clips drawn in the same cell size share the box, as
 * on the board. A clip with a bigger cell (the win clips) shows the still at its true relative size, feet on the same anchor.
 */
export function stillBox(clip: Pick<Clip, 'cell' | 'anchor'>, idle: Pick<Clip, 'cell' | 'anchor'>): { left: string; top: string; width: string; height: string } {
  if (clip.cell === idle.cell || !(clip.cell > 0)) return { left: '0%', top: '0%', width: '100%', height: '100%' };
  const pct = (n: number): string => `${Math.round((n / clip.cell) * 10000) / 100}%`;
  return { left: pct(clip.anchor[0] - idle.anchor[0]), top: pct(clip.anchor[1] - idle.anchor[1]), width: pct(idle.cell), height: pct(idle.cell) };
}

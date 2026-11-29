// Tiered level map. Pure: the tutorial, then one tier per board size, per-tier progress,
// the single padlock preview for the next tier, and the end-of-tier / milestone card. Level numbers held in a Tier
// (first, last) are stored numbers; every piece of text uses the numbers the player sees (numbering.ts).
// Nothing here changes what unlocks what: `unlocked` only moves when a level is won.
import { isMilestoneLevel } from './milestones';
import { FIRST_LEVEL, TUTORIAL_LEVELS, inTutorial, levelName, levelNameLower, shownNumber } from './numbering';
import { levelSize } from './puzzle';
import { MAX_FLAMES, flameCount } from './rating';

export interface Tier {
  index: number;
  size: number;
  first: number;
  last: number | null;
  count: number | null;
  endless: boolean;
  label: string;
  range: string;
}

export interface TierProgress {
  done: number;
  count: number | null;
  flames: number;
  maxFlames: number | null;
  complete: boolean;
  perfect: boolean;
}

// The tiers are read off levelSize(), so this file can never disagree with the generated boards. The tutorial
// (stored levels 1 to 10) is its own section, so the first sized tier starts at the level shown as "Level 1".
const SCAN_TO = 400;
const SIZES: { size: number; first: number }[] = [];
for (let level = FIRST_LEVEL; level <= SCAN_TO; level++) {
  if (levelSize(level) !== SIZES[SIZES.length - 1]?.size) SIZES.push({ size: levelSize(level), first: level });
}

/** Every tier, in order. The last one is endless (`last` and `count` are null). */
export const TIERS: readonly Tier[] = SIZES.map((t, i) => {
  const next = SIZES[i + 1];
  const last = next ? next.first - 1 : null;
  return {
    index: i,
    size: t.size,
    first: t.first,
    last,
    count: last === null ? null : last - t.first + 1,
    endless: last === null,
    label: `${t.size}×${t.size}`,
    range: last === null ? `${shownNumber(t.first)}+` : `${shownNumber(t.first)}–${shownNumber(last)}`,
  };
});

const tierAt = (i: number): Tier => TIERS[i] as Tier;
const asTier = (tier: number | Tier): Tier => (typeof tier === 'number' ? tierAt(tier) : tier);

/** Index of the tier a campaign level belongs to (levels below 1 count as the first tier). */
export function tierIndexOf(level: number): number {
  const n = Number.isFinite(level) ? Math.max(1, Math.trunc(level)) : 1;
  let found = 0;
  for (const t of TIERS) if (n >= t.first) found = t.index;
  return found;
}

export const tierOf = (level: number): Tier => tierAt(tierIndexOf(level));

type Entry = { done?: unknown; stars?: unknown } | null | undefined;
const isDone = (entry: Entry): boolean => Boolean(entry && entry.done);
const flamesOf = (entry: Entry): number => (isDone(entry) ? flameCount((entry?.stars as number) || 1) : 0);

/** Progress in one tier from the save's `levels` map. A finished level with no stars counts as one flame. */
export function tierProgress(tier: number | Tier, levels: unknown): TierProgress {
  const t = asTier(tier);
  const src = (levels && typeof levels === 'object' ? levels : {}) as Record<string, Entry>;
  let done = 0;
  let flames = 0;
  const to = t.last === null ? Math.max(t.first, ...Object.keys(src).map(Number).filter(Number.isFinite)) : t.last;
  for (let level = t.first; level <= to; level++) {
    const entry = src[level];
    if (isDone(entry)) {
      done++;
      flames += flamesOf(entry);
    }
  }
  const count = t.count;
  return {
    done,
    count,
    flames,
    maxFlames: count === null ? null : count * MAX_FLAMES,
    complete: count !== null && done >= count,
    perfect: count !== null && flames >= count * MAX_FLAMES,
  };
}

/** Header summary, e.g. "12 of 75 flames" (endless: "12 flames"). */
export function flamesSummary(p: TierProgress): string {
  const unit = p.flames === 1 ? 'flame' : 'flames';
  return p.maxFlames === null ? `${p.flames} ${unit}` : `${p.flames} of ${p.maxFlames} flames`;
}

/** Header sub-line, e.g. "Levels 1–25 · 10 of 25 done" (endless: "Levels 161+ · 3 done"). */
export function tierSubline(tier: number | Tier, p: TierProgress): string {
  const t = asTier(tier);
  return `Levels ${t.range} · ${p.count === null ? `${p.done} done` : `${p.done} of ${p.count} done`}`;
}

/** Every tier up to the one the player is in, and one padlock preview for the next. */
export function mapTiers(unlocked: number): { open: Tier[]; preview: Tier | null; current: Tier } {
  const cur = tierIndexOf(unlocked);
  return { open: TIERS.slice(0, cur + 1), preview: TIERS[cur + 1] ?? null, current: tierAt(cur) };
}

/** The level that has to be finished to open `tier` (the last level of the tier before), or null for the first. */
export function unlockLevelFor(tier: number | Tier): number | null {
  const t = asTier(tier);
  return t.index === 0 ? null : tierAt(t.index - 1).last;
}

/** Text under the padlock preview, e.g. "Levels 26–60. Finish level 25 to unlock." */
export function previewLine(tier: number | Tier): string {
  const t = asTier(tier);
  const key = unlockLevelFor(t);
  return `Levels ${t.range}. Finish ${key === null ? 'the tutorial' : levelNameLower(key)} to unlock.`;
}

/** Level numbers drawn as tiles in a tier's grid: finished levels and the one to play next. */
export function tierLevels(tier: number | Tier, unlocked: number): number[] {
  const t = asTier(tier);
  const reached = Math.trunc(unlocked) || 1;
  if (reached < t.first) return []; // still in the tutorial: nothing in this tier is open yet
  const top = Math.max(t.first, reached);
  const last = t.last === null ? top : Math.min(t.last, top);
  const out: number[] = [];
  for (let level = t.first; level <= last; level++) out.push(level);
  return out;
}

/** How many levels of a sized tier are still locked (0 for the endless tier). */
export function lockedCount(tier: number | Tier, unlocked: number): number {
  const t = asTier(tier);
  if (t.last === null) return 0;
  return Math.max(0, t.last - Math.max(t.first - 1, Math.trunc(unlocked) || 1));
}

/** One line for the locked rest of a tier, e.g. "24 more levels to unlock", or ''. */
export function lockedLine(tier: number | Tier, unlocked: number): string {
  const n = lockedCount(tier, unlocked);
  return n === 0 ? '' : `${n} more ${n === 1 ? 'level' : 'levels'} to unlock`;
}

export interface TierEndCard {
  kind: 'tierEnd' | 'milestone';
  level: number;
  tier: Tier;
  progress: TierProgress;
  nextTier: Tier | null;
  nextLevel: number;
  title: string;
  text: string;
  nextText: string;
  button: string;
}

/** The tutorial as a section of the map: stored levels 1 to 10, always 5×5. */
export const TUTORIAL_TIER: Tier = { index: -1, size: 5, first: 1, last: TUTORIAL_LEVELS, count: TUTORIAL_LEVELS, endless: false, label: 'Tutorial', range: `1–${TUTORIAL_LEVELS}` };

/** The two cards inside the tutorial: after its first level, and when it is finished. */
function tutorialCard(level: number, levels: unknown): TierEndCard {
  const p = tierProgress(TUTORIAL_TIER, levels);
  const nextTier = tierAt(0);
  const base = { level, tier: TUTORIAL_TIER, progress: p, nextTier, nextLevel: level + 1, button: `Play ${levelNameLower(level + 1)}` };
  if (level === TUTORIAL_LEVELS) {
    return {
      ...base,
      kind: 'tierEnd',
      title: 'Tutorial complete!',
      text: `You finished the tutorial and earned ${flamesSummary(p)}.` + (p.perfect ? ' Every flame, wow.' : ''),
      nextText: `Next up: Level 1. ${nextTier.label} has ${nextTier.count} levels, then the boards get bigger.`,
    };
  }
  const text = `The tutorial has ${TUTORIAL_LEVELS} short levels. Every one you finish opens the next, and you can jump ahead to Level 1 whenever you like.`;
  return { ...base, kind: 'milestone', title: 'Your first level is done!', text, nextText: '' };
}

/** The card shown after a milestone level when the player taps Next, or null for any other level. */
export function tierEndCard(level: number, levels: unknown): TierEndCard | null {
  if (!isMilestoneLevel(level)) return null;
  if (inTutorial(level)) return tutorialCard(level, levels);
  const t = tierOf(level);
  const p = tierProgress(t, levels);
  const nextTier = TIERS[t.index + 1] ?? null;
  const nextLevel = level + 1;
  const base = { level, tier: t, progress: p, nextTier, nextLevel, button: `Play ${levelNameLower(nextLevel)}` };
  if (t.last === level) {
    return {
      ...base,
      kind: 'tierEnd',
      title: `${t.label} levels complete!`,
      text: `You finished levels ${t.range} and earned ${flamesSummary(p)}.` + (p.perfect ? ' Every flame, wow.' : ''),
      nextText: nextTier ? `Next up: ${nextTier.label} levels, from level ${shownNumber(nextTier.first)}. The boards get bigger.` : '',
    };
  }
  const first = level === t.first;
  const text = first
    ? `${t.label} has ${t.count} levels. Every one you finish opens the next.`
    : t.endless
      ? `${p.done} ${p.done === 1 ? 'level' : 'levels'} finished in the ${t.label} levels, ${flamesSummary(p)} so far.`
      : `${p.done} of ${p.count} ${t.label} levels finished, ${flamesSummary(p)} so far.`;
  return { ...base, kind: 'milestone', title: first ? 'Level 1 is done!' : `${levelName(level)} done!`, text, nextText: '' };
}

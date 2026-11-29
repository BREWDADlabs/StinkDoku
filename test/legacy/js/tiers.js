// Tiered level map. Pure functions, no DOM: one tier per board size, per-tier progress,
// the single padlock preview for the next tier, and the end-of-tier / milestone card.
//
// Kept in its own file on purpose: index.html must never import a NEW name from a module that older service workers
// already have cached, or returning web players get a dead board for one launch (new page + old cached module =
// link error). A new file is always fetched from the network.
//
// Nothing here changes what unlocks what: `unlocked` still only moves when a level is won, so a tier opens by
// playing the levels before it. There is nothing to buy, tip or skip for money.
import { levelSize } from '../../../src/shared/puzzle.js';
import { isMilestoneLevel } from './milestones.js';
import { MAX_FLAMES, flameCount } from './rating.js';

// The tiers are read off levelSize() (5x5 up to 25, 6x6 to 60, 7x7 to 105, 8x8 to 160, then endless 9x9), so this
// file can never disagree with the boards the game actually generates.
const SCAN_TO = 400;
const SIZES = [];
for (let level = 1; level <= SCAN_TO; level++) if (levelSize(level) !== SIZES[SIZES.length - 1]?.size) SIZES.push({ size: levelSize(level), first: level });

/**
 * Every tier, in order. The last one is endless (`last` is null, `count` is null).
 * @type {{index:number,size:number,first:number,last:number|null,count:number|null,endless:boolean,label:string,range:string}[]}
 */
export const TIERS = SIZES.map((t, i) => {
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
    range: last === null ? `${t.first}+` : `${t.first}–${last}`,
  };
});

/** Index of the tier a campaign level belongs to (levels below 1 count as the first tier). */
export function tierIndexOf(level) {
  const n = Number.isFinite(level) ? Math.max(1, Math.trunc(level)) : 1;
  let found = 0;
  for (const t of TIERS) if (n >= t.first) found = t.index;
  return found;
}

export const tierOf = level => TIERS[tierIndexOf(level)];

const isDone = entry => Boolean(entry && entry.done);
const flamesOf = entry => (isDone(entry) ? flameCount(entry.stars || 1) : 0);

/**
 * Progress in one tier from the save's `levels` map ({[n]:{done,stars,...}}). Only finished levels count; a finished
 * level with no stars recorded counts as one flame, the same default the old picker used.
 * `maxFlames` and `count` are null in the endless tier (it has no total).
 */
export function tierProgress(tier, levels) {
  const t = typeof tier === 'number' ? TIERS[tier] : tier;
  const src = levels && typeof levels === 'object' ? levels : {};
  let done = 0, flames = 0;
  const to = t.last === null ? Math.max(t.first, ...Object.keys(src).map(Number).filter(Number.isFinite)) : t.last;
  for (let level = t.first; level <= to; level++) {
    const entry = src[level];
    if (isDone(entry)) { done++; flames += flamesOf(entry); }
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
export function flamesSummary(p) {
  const unit = p.flames === 1 ? 'flame' : 'flames';
  return p.maxFlames === null ? `${p.flames} ${unit}` : `${p.flames} of ${p.maxFlames} flames`;
}

/** Header sub-line, e.g. "Levels 1–25 · 10 of 25 done" (endless: "Levels 161+ · 3 done"). */
export function tierSubline(tier, p) {
  const t = typeof tier === 'number' ? TIERS[tier] : tier;
  return `Levels ${t.range} · ${p.count === null ? `${p.done} done` : `${p.done} of ${p.count} done`}`;
}

/**
 * What the picker shows for a player whose highest unlocked level is `unlocked`: every tier up to and including the
 * one that level is in, and exactly one padlock preview for the tier after it (none when the player is already in
 * the endless tier). Later tiers stay hidden.
 */
export function mapTiers(unlocked) {
  const cur = tierIndexOf(unlocked);
  return { open: TIERS.slice(0, cur + 1), preview: TIERS[cur + 1] || null, current: TIERS[cur] };
}

/** The level that has to be finished to open `tier` (the last level of the tier before it), or null for the first tier. */
export function unlockLevelFor(tier) {
  const t = typeof tier === 'number' ? TIERS[tier] : tier;
  return t.index === 0 ? null : TIERS[t.index - 1].last;
}

/** Text under the padlock preview, e.g. "Levels 26–60. Finish level 25 to unlock." */
export function previewLine(tier) {
  const t = typeof tier === 'number' ? TIERS[tier] : tier;
  return `Levels ${t.range}. Finish level ${unlockLevelFor(t)} to unlock.`;
}

/**
 * Level numbers to draw as tiles in a tier's grid: the levels the player has already unlocked (finished ones and
 * the one to play next). Levels still locked are not drawn as tiles; `lockedCount` / `lockedLine` stand in for them.
 */
export function tierLevels(tier, unlocked) {
  const t = typeof tier === 'number' ? TIERS[tier] : tier;
  const top = Math.max(t.first, Math.trunc(unlocked) || 1);
  const last = t.last === null ? top : Math.min(t.last, top);
  const out = [];
  for (let level = t.first; level <= last; level++) out.push(level);
  return out;
}

/** How many levels of a sized tier are still locked (0 once the whole tier is open; always 0 for the endless tier). */
export function lockedCount(tier, unlocked) {
  const t = typeof tier === 'number' ? TIERS[tier] : tier;
  if (t.last === null) return 0;
  return Math.max(0, t.last - Math.max(t.first - 1, Math.trunc(unlocked) || 1));
}

/** One line for the locked rest of a tier, e.g. "24 more levels to unlock", or '' when nothing is locked. */
export function lockedLine(tier, unlocked) {
  const n = lockedCount(tier, unlocked);
  return n === 0 ? '' : `${n} more ${n === 1 ? 'level' : 'levels'} to unlock`;
}

/**
 * The card shown after a milestone level (see isMilestoneLevel) when the player taps Next, or null for any other
 * level. `kind` is 'tierEnd' for the last level of a board size and 'milestone' otherwise.
 * Call it after the win has been saved, so `levels` already holds the level just finished.
 */
export function tierEndCard(level, levels) {
  if (!isMilestoneLevel(level)) return null;
  const t = tierOf(level);
  const p = tierProgress(t, levels);
  const nextTier = TIERS[t.index + 1] || null;
  const atEnd = t.last === level;
  const nextLevel = level + 1;
  if (atEnd) {
    return {
      kind: 'tierEnd', level, tier: t, progress: p, nextTier, nextLevel,
      title: `${t.label} levels complete!`,
      text: `You finished levels ${t.range} and earned ${flamesSummary(p)}.`
        + (p.perfect ? ' Every flame, wow.' : ''),
      nextText: nextTier ? `Next up: ${nextTier.label} levels, from level ${nextTier.first}. The boards get bigger.` : '',
      button: `Play level ${nextLevel}`,
    };
  }
  const first = level === t.first;
  return {
    kind: 'milestone', level, tier: t, progress: p, nextTier, nextLevel,
    title: first ? 'Your first level is done!' : `Level ${level} done!`,
    text: first
      ? `${t.label} has ${t.count} levels. Every one you finish opens the next.`
      : t.endless
        ? `${p.done} ${p.done === 1 ? 'level' : 'levels'} finished in the ${t.label} levels, ${flamesSummary(p)} so far.`
        : `${p.done} of ${p.count} ${t.label} levels finished, ${flamesSummary(p)} so far.`,
    nextText: '',
    button: `Play level ${nextLevel}`,
  };
}

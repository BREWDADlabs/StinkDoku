// What the store does when a game is won: records it in the save (flames, best time, unlock, stats), publishes the
// result for the results sheet, and counts the dragons placed. A practice game (mode 'daily') records nothing.
import { isMilestoneLevel } from '../../core/milestones';
import { recordWin, type WinResult } from '../../core/winning';
import { START_PUFFS, type Play } from '../../core/board';
import { dragonSlot } from '../../brand/dragons';
import type { Runtime } from './runtime';

/** The result of the win in progress. */
export interface WinState {
  result: WinResult;
  mode: 'campaign' | 'daily';
  level: number | null;
  date: string | null;
  /** Level 1, every 25th level and the last of each board size get the full ceremony. */
  milestone: boolean;
  /** Board size. */
  n: number;
  /** What cost a flame on this board, for the results sheet. Not saved. */
  missed?: { hints: boolean; puffs: boolean; relaxed: boolean };
}

/** Counts a correct dragon: stats.wins (shown as "Dragons placed") and the per-dragon count for the family page. Campaign only. */
export function countPlaced(rt: Runtime, play: Play, indexes: number[]): void {
  const mode = rt.s.mode.value;
  if (indexes.length === 0 || mode !== 'campaign') return;
  const level = rt.s.level.value;
  if (mode === 'campaign' && level !== null && level > rt.s.save.value.unlocked) return; // a tester jump is never recorded
  const save = rt.s.save.value;
  const next = { ...save, stats: { ...save.stats, wins: (save.stats.wins || 0) + indexes.length } };
  rt.s.save.value = next;
  // Written at once, like the per-dragon counts below. A replay of a finished board is never saved while it is
  // played, so without this the dragons placed in a replay that was left unfinished were counted for the family
  // page but lost from "Dragons placed".
  rt.persistence.writeSave(next);
  const counts = [...rt.s.extras.value.dragonCounts];
  for (const i of indexes) {
    const slot = dragonSlot(play.puzzle.regions[i] as number);
    counts[slot] = (counts[slot] ?? 0) + 1;
  }
  const extras = { ...rt.s.extras.value, dragonCounts: counts };
  rt.s.extras.value = extras;
  rt.persistence.writeExtras(extras);
}

/** A won practice game leaves no unfinished entry behind to resume (a day finished by an older app is kept). */
function dropPractice(rt: Runtime, date: string): void {
  const save = rt.s.save.value;
  const entry = save.daily[date];
  if (!entry || entry.done) return;
  const daily = { ...save.daily };
  delete daily[date];
  const next = { ...save, daily };
  rt.s.save.value = next;
  rt.persistence.writeSave(next);
}

/** Records the win and publishes it. Race and head-to-head are recorded by their own flows. */
export function finishWin(rt: Runtime): void {
  const play = rt.s.play.value;
  const mode = rt.s.mode.value;
  if (!play || (mode !== 'campaign' && mode !== 'daily')) return;
  const level = rt.s.level.value;
  const date = rt.s.date.value;
  const seconds = Math.floor(rt.s.elapsedMs.value / 1000);
  const { save, result } = recordWin(rt.s.save.value, { mode, level, date, puffs: play.puffs, hintsUsed: play.hintsUsed, seconds, n: play.puzzle.n, relaxed: play.relaxed });
  if (result.recorded) {
    rt.s.save.value = save;
    rt.persistence.writeSave(save);
  } else if (mode === 'daily' && date) dropPractice(rt, date);
  rt.s.win.value = { result, mode, level, date, milestone: mode === 'campaign' && level !== null && isMilestoneLevel(level), n: play.puzzle.n, missed: { hints: play.hintsUsed > 0, puffs: play.puffs < START_PUFFS || (play.wrongs ?? 0) > 0, relaxed: Boolean(play.relaxed) } };
}

// Relaxed play in the store: which boards it applies to, and what moving the switch does to a board that is open.
import type { Play } from '../../core/board';
import { inTutorial } from '../../core/numbering';
import type { Runtime } from './runtime';

/** Relaxed play applies to campaign and daily practice only (a race or a match is never relaxed). */
export function withRelaxed(rt: Runtime, play: Play, mode: string | null = rt.s.mode.value): Play {
  // The tutorial (and a lesson board, which has no level) never costs a puff: a learner cannot lose there.
  const level = rt.s.level.value;
  const forgiving = mode === 'campaign' && (level === null || inTutorial(level));
  const relaxed = rt.s.extras.value.prefs.relaxed && (mode === 'campaign' || mode === 'daily');
  return forgiving || relaxed ? { ...play, ...(relaxed ? { relaxed: true } : {}), ...(forgiving ? { forgiving: true } : {}) } : play;
}

/**
 * The Relaxed play switch was moved while a level or the practice board is open: it counts from here on. Switched on,
 * the count of let-off mistakes starts at zero (mistakes made before already cost their puffs). Switched off, a try
 * with a mistake that was let off stays relaxed, the same as after closing the app (see restorePlay).
 */
export function followRelaxed(rt: Runtime): void {
  const play = rt.s.play.value;
  const mode = rt.s.mode.value;
  if (!play || play.done || play.lost || rt.s.held.value || (mode !== 'campaign' && mode !== 'daily')) return;
  if (rt.s.extras.value.prefs.relaxed) {
    if (!play.relaxed) rt.s.play.value = { ...play, relaxed: true, wrongs: 0 };
  } else if (play.relaxed && (play.wrongs ?? 0) === 0) {
    rt.s.play.value = { ...play, relaxed: false };
  }
}

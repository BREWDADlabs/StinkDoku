// The game store: one set of signals for the whole client, and the actions that change them.
// Rule changes go through the pure reducers in core/board.ts; screens only read signals and call actions.
// Saving is debounced (300 ms) and immediate on pause or when the app goes to the background.
import { applyHint, createPlay, doubleTapCell, longPress, paintCells, redo, secondWind, tapCell, undo, type Play } from '../../core/board';
import { canSkipLevel } from '../../core/levels';
import { FIRST_LEVEL, inTutorial } from '../../core/numbering';
import { diffPlay } from '../../core/feedback';
import { hintsLeft, pickHint } from '../../core/hints';
import { autoPausable } from '../../core/pause';
import { keyOf, restorePlay, tableOf } from './progress';
import { parkActions } from './parkActions';
import { createRuntime, type Runtime } from './runtime';
import { countPlaced, finishWin } from './win';
import type { GameStore, Persistence, StartOptions } from './types';

export type { GameStore, Persistence, Screen } from './types';

type Actions = Omit<GameStore, keyof Runtime['s']>;

/** Runs a board reducer. Ignored while paused, held, hidden or finished. */
function act(rt: Runtime, change: (play: Play) => Play, cell?: number, kind?: 'undo' | 'redo' | 'swipe'): void {
  const play = rt.s.play.value;
  if (!play || rt.s.paused.value || rt.s.held.value || rt.over() || !rt.visible()) return;
  if ((kind === 'undo' || kind === 'redo') && rt.s.mode.value === 'h2h') return; // no undo or redo in a match
  const next = change(play);
  if (next === play) return;
  rt.s.play.value = next;
  rt.s.hint.value = null; // any change to the board retires the hint on screen
  rt.touch();
  const events = diffPlay(play, next, cell, kind);
  rt.emit(events);
  countPlaced(rt, next, events.flatMap((e) => (e.type === 'placed' ? [e.index] : [])));
  if (next.lost && !play.lost && rt.s.mode.value === 'campaign' && rt.s.level.value !== null) {
    rt.losses[rt.s.level.value] = (rt.losses[rt.s.level.value] ?? 0) + 1;
  }
  if (next.done || next.lost) {
    rt.clock.stop();
    rt.saveNow();
    if (next.done) finishWin(rt);
  } else if ((next.wrongs ?? 0) > (play.wrongs ?? 0)) rt.saveNow(); // a mistake is written at once: closing the app in the next instant must not give the puff back
  else rt.persister.schedule();
}

/** Relaxed play applies to campaign and daily practice only (a race or a match is never relaxed). */
function withRelaxed(rt: Runtime, play: Play, mode: string | null = rt.s.mode.value): Play {
  // The tutorial (and a lesson board, which has no level) never costs a puff: a learner cannot lose there.
  const level = rt.s.level.value;
  const forgiving = mode === 'campaign' && (level === null || inTutorial(level));
  const relaxed = rt.s.extras.value.prefs.relaxed && (mode === 'campaign' || mode === 'daily');
  return forgiving || relaxed ? { ...play, ...(relaxed ? { relaxed: true } : {}), ...(forgiving ? { forgiving: true } : {}) } : play;
}

/** A new try on the same board: full puffs and an empty board. */
function fresh(rt: Runtime, puzzle: Play['puzzle']): Play {
  const race = rt.s.race.value;
  const old = rt.s.play.value;
  if (race && old) rt.s.race.value = { ...race, mistakes: race.mistakes + (old.wrongs ?? 0) };
  const play = withRelaxed(rt, createPlay(puzzle));
  // A race is one race however often its board is started again: the mistakes above and the hints taken both carry
  // over, so a restart never hands out three more hints (the server counts every hint of the race).
  return race && old ? { ...play, hintsUsed: old.hintsUsed } : play;
}

/**
 * Restart on a board still in play: the board is cleared, and the puffs, the hints used, the mistakes and the clock
 * carry on, so a restart cannot be used to take back a mistake. A lost or finished board starts a new attempt instead.
 */
function cleared(play: Play): Play {
  return { ...play, marks: play.marks.map(() => 0 as Play['marks'][number]), undo: [], redo: [], lastTap: null };
}

/**
 * True when a restart keeps the attempt (a level or the practice board still in play): cleared() then empties the board
 * and the puffs, hints and time stay. A race keeps its own rule (fresh() carries its mistakes and hints over), and a
 * lost or finished board starts a new attempt.
 */
function keepsAttempt(mode: string | null, play: Play): boolean {
  return (mode === 'campaign' || mode === 'daily') && !play.lost && !play.done;
}

function boardActions(rt: Runtime): Pick<Actions, 'tap' | 'doubleTap' | 'longPress' | 'paintCells' | 'undo' | 'redo' | 'useHint'> {
  return {
    tap: (i, at) => act(rt, (play) => tapCell(play, i, at ?? rt.now()), i),
    doubleTap: (i, at) => act(rt, (play) => doubleTapCell(play, i, at ?? rt.now()), i),
    longPress: (i) => act(rt, (play) => longPress(play, i), i),
    paintCells: (cells, mode) => act(rt, (play) => paintCells(play, cells, mode), undefined, 'swipe'),
    undo: () => act(rt, undo, undefined, 'undo'),
    redo: () => act(rt, redo, undefined, 'redo'),
    useHint() {
      const play = rt.s.play.value;
      if (!play || rt.s.paused.value || rt.s.held.value || rt.over() || hintsLeft(play.hintsUsed) <= 0) return false;
      rt.s.play.value = applyHint(play);
      rt.emit([{ type: 'hint' }]);
      rt.touch();
      rt.persister.schedule();
      return true;
    },
  };
}

function hintActions(rt: Runtime): Pick<Actions, 'showHint' | 'dismissHint' | 'markHint'> {
  const { s } = rt;
  return {
    showHint() {
      const play = s.play.value;
      if (!play || s.paused.value || s.held.value || rt.over() || s.mode.value === 'h2h') return null; // no hints in a match
      if (s.hint.value) return s.hint.value; // the same hint again costs nothing
      if (hintsLeft(play.hintsUsed) <= 0) return null;
      const hint = pickHint(play);
      if (!hint) return null;
      s.play.value = applyHint(play);
      s.hint.value = hint;
      rt.emit([{ type: 'hint' }]);
      rt.touch();
      rt.persister.schedule();
      return hint;
    },
    dismissHint() {
      if (!s.held.value) s.hint.value = null;
    },
    markHint() {
      const hint = s.hint.value;
      const play = s.play.value;
      if (!hint || !play || s.held.value) return false;
      if (hint.kind === 'fixMark') {
        const cell = hint.cells[0] as number;
        act(rt, (p) => tapCell(p, cell, rt.now()), cell);
        return true;
      }
      if (hint.placement || hint.cells.length === 0) return false; // a hint never places a dragon for you
      act(rt, (p) => paintCells(p, hint.cells, 'x'));
      return true;
    },
  };
}

function lossActions(rt: Runtime): Pick<Actions, 'secondWind' | 'tryAgain' | 'skipLevel' | 'skipTutorial' | 'lossCount'> {
  const { s } = rt;
  return {
    secondWind() {
      const play = s.play.value;
      if (!play || s.mode.value !== 'campaign' || s.held.value) return false;
      const next = secondWind(play);
      if (next === play) return false;
      s.play.value = next;
      s.paused.value = false;
      rt.touch();
      rt.refreshClock();
      rt.persister.schedule();
      return true;
    },
    tryAgain() {
      if (!s.play.value || s.held.value) return;
      s.play.value = fresh(rt, s.play.value.puzzle);
      s.hint.value = null;
      s.win.value = null;
      s.elapsedMs.value = 0;
      s.paused.value = false;
      rt.touch();
      rt.refreshClock();
      rt.persister.schedule();
    },
    skipLevel() {
      const level = s.level.value;
      if (s.mode.value !== 'campaign' || level === null || !canSkipLevel(level, rt.losses[level] ?? 0)) return null;
      const save = { ...s.save.value, unlocked: Math.max(s.save.value.unlocked, level + 1) };
      s.save.value = save;
      rt.persistence.writeSave(save);
      return level + 1;
    },
    skipTutorial() {
      if (s.save.value.unlocked < FIRST_LEVEL) {
        const save = { ...s.save.value, unlocked: FIRST_LEVEL };
        s.save.value = save;
        rt.persistence.writeSave(save);
      }
      return FIRST_LEVEL;
    },
    lossCount: (level) => rt.losses[level ?? s.level.value ?? -1] ?? 0,
  };
}

/**
 * Ten minutes of running clock without a touch: the board pauses itself and those minutes are not charged. A race keeps
 * its clock on the server and a match cannot pause, so only a campaign or a daily practice board is paused.
 */
function watchIdle(rt: Runtime, pause: () => void): void {
  const { s } = rt;
  rt.idle.fn = (ranMs) => {
    if (!autoPausable(s.mode.value ?? undefined) || s.paused.value) return;
    s.elapsedMs.value = Math.max(0, s.elapsedMs.value - ranMs);
    pause();
  };
}

function lifecycleActions(rt: Runtime): Pick<Actions, 'go' | 'startPlay' | 'pause' | 'resume' | 'restart' | 'setVisible' | 'touch'> {
  const { s } = rt;
  const pause = (): void => {
    if (!s.play.value || rt.over() || s.mode.value === 'h2h' || s.held.value) return;
    s.paused.value = true;
    rt.saveNow();
    rt.refreshClock();
  };
  watchIdle(rt, pause);
  return {
    go: (screen) => void (s.screen.value = screen),
    startPlay({ mode, puzzle, level, date }: StartOptions) {
      if (rt.persister.pending()) rt.saveNow();
      const key = keyOf(mode, level ?? null, date ?? null);
      const table = tableOf(mode);
      const play = restorePlay(puzzle, table && key !== null ? s.save.value[table][key] : undefined);
      // An unfinished race stays in the save (Resume finds it there); it is not the game on screen once another starts.
      if (mode !== 'race') s.race.value = null;
      s.mode.value = mode;
      s.level.value = level ?? null;
      s.date.value = date ?? null;
      s.paused.value = false;
      s.elapsedMs.value = play.elapsedMs;
      s.play.value = withRelaxed(rt, play, mode);
      s.hint.value = null;
      s.win.value = null;
      s.held.value = false; // a new game is never behind the Welcome back cover
      s.screen.value = 'play';
      rt.touch();
      rt.refreshClock();
    },
    pause,
    resume() {
      if (s.held.value) return;
      s.paused.value = false;
      rt.touch();
      rt.refreshClock();
    },
    restart() {
      const play = s.play.value;
      if (!play || s.mode.value === 'h2h' || s.held.value) return; // a match cannot be restarted
      const keep = keepsAttempt(s.mode.value, play); // see keepsAttempt() above
      s.play.value = keep ? cleared(play) : fresh(rt, play.puzzle);
      s.hint.value = s.win.value = null;
      if (!keep) s.elapsedMs.value = 0;
      s.paused.value = false;
      rt.touch();
      rt.refreshClock();
      rt.persister.schedule();
    },
    setVisible(v) {
      rt.setVisibleFlag(v);
      if (!v) {
        if (autoPausable(s.mode.value ?? undefined) && !s.paused.value) pause();
        else rt.saveNow();
      }
      rt.refreshClock();
    },
    touch: rt.touch,
  };
}

function dataActions(rt: Runtime): Pick<Actions, 'updateSettings' | 'updateExtras' | 'updateSave' | 'setSettings' | 'setRace' | 'patchPlay' | 'flush' | 'dispose'> {
  const { s, persistence: p } = rt;
  return {
    updateSettings(patch) {
      const next = { ...s.settings.value, ...patch, settingsUpdatedAt: rt.now() };
      s.settings.value = next;
      p.writeSettings(next);
    },
    updateSave(change, opts) {
      const next = change(s.save.value);
      s.save.value = next;
      p.writeSave(next, opts);
    },
    setSettings(next) {
      s.settings.value = next;
      p.writeSettings(next);
    },
    setRace(race) {
      s.race.value = race;
      rt.refreshClock();
    },
    patchPlay(change) {
      if (s.play.value) s.play.value = change(s.play.value);
    },
    updateExtras(change) {
      const next = change(s.extras.value);
      s.extras.value = next;
      p.writeExtras(next);
    },
    flush: () => rt.saveNow(),
    dispose() {
      rt.clock.stop();
      rt.saveNow();
    },
  };
}

export function createGameStore(o: { persistence: Persistence; now?: () => number }): GameStore {
  const rt = createRuntime(o);
  return { ...rt.s, ...boardActions(rt), ...lifecycleActions(rt), ...lossActions(rt), ...hintActions(rt), ...dataActions(rt), ...parkActions(rt) };
}

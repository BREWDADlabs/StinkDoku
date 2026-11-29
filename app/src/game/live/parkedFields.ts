// The parked-game field inventory (docs/FRIENDS_PROTOCOL.md section 9).
// Every key of `Play` and every signal of `GameStore` is listed here as `parked` (it is in the snapshot) or
// `derived` (it is not, and the reason says why that loses nothing). A field added later does not compile until
// it is listed, and parkedFields.test.ts checks the lists against a real board and a real store.
import type { Play } from '../../core/board';
import type { GameStore } from '../store/types';

export type FieldRule =
  | { kind: 'parked'; /** Where it sits in the snapshot. */ at: string }
  | { kind: 'derived'; /** Why it does not need to be in the snapshot. */ reason: string };

/** The keys of GameStore that hold a signal (the actions are functions and have no `peek`). */
export type StoreSignalKey = { [K in keyof GameStore]: GameStore[K] extends { peek(): unknown } ? K : never }[keyof GameStore];

const parked = (at: string): FieldRule => ({ kind: 'parked', at });
const derived = (reason: string): FieldRule => ({ kind: 'derived', reason });

export const PLAY_FIELDS: { [K in keyof Required<Play>]: FieldRule } = {
  puzzle: parked('play.puzzle'),
  marks: parked('play.marks'),
  puffs: parked('play.puffs'),
  hintsUsed: parked('play.hintsUsed'),
  elapsedMs: parked('play.elapsedMs (synced from the clock before the snapshot is written; the clock itself is elapsedMs)'),
  undo: parked('play.undo'),
  redo: parked('play.redo'),
  lastTap: derived('Always null in the snapshot: a double-tap window (400 ms) cannot span a match.'),
  done: parked('play.done'),
  lost: parked('play.lost'),
  secondWindUsed: parked('play.secondWindUsed'),
  relaxed: parked('play.relaxed'),
  forgiving: parked('play.forgiving (a tutorial board that does not count wrong dragons)'),
  wrongs: parked('play.wrongs'),
};

export const STORE_SIGNALS: { [K in StoreSignalKey]: FieldRule } = {
  screen: derived('The screen comes from the nav stack, and the nav stack is parked (snapshot.nav).'),
  play: parked('play'),
  mode: parked('mode'),
  level: parked('level'),
  date: parked('date'),
  save: derived('Kept under its own storage key. Park flushes it (saveNow) as a second copy; restore flushes it again and never rolls it back.'),
  extras: derived('Kept under its own storage key and not changed by a match.'),
  settings: derived('Kept under its own storage key and not changed by a match.'),
  online: derived('Set again by the next server call.'),
  paused: parked('paused'),
  elapsedMs: parked('elapsedMs'),
  asleep: derived('Idle animation state. It restarts from awake when the board is touched.'),
  events: derived('The feedback of the last action. Replaying it would repeat a sound or a toast.'),
  hint: parked('hint'),
  win: derived('Park refuses (reason "finished") while win is not null or the board is done, so win is null on every parked game. The win itself is written to the save when it happens. Adopt sets it to null.'),
  race: derived('Park refuses (reason "timed") while race is not null, so race is null on every parked game. A race is never parked: the invite is deferred instead. Adopt sets it to null.'),
  held: derived('The hold itself: true from a park until the tap on the Welcome back cover after the restore. Adopt sets it; it is never read from the snapshot.'),
};

/** State outside `Play` and the signals that the snapshot also carries. */
export const OTHER_PARKED: Record<'nav' | 'losses' | 'saveMark', FieldRule> = {
  nav: parked('nav (the screen stack)'),
  saveMark: parked('saveMark (the mark of the normal save entry of this board at park time; restore compares it, see parkedStale.ts)'),
  losses: parked('losses (losses per campaign level since the app started, for the Skip button)'),
};

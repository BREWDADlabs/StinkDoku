// The stale parked game guard. A restore that fails keeps the parked key, and the next launch
// tries again. In between, the player may have carried on with the same board from the normal save. Putting the
// parked game back then would write an older game over newer progress. So:
//
//   At park time the snapshot records `saveMark`: a mark of the normal save's in-progress entry for the parked board
//   (save.levels[level] or save.daily[date]), taken right after the save was flushed, or 'none' when the normal save
//   does not hold the board (a replay of a finished level, a tester jump, no board).
//
//   At restore the entry now in the normal save is marked the same way. The parked game is put back only when that
//   mark is  (a) the snapshot's saveMark: nothing has touched the entry since the park, or
//            (b) the mark of the entry the snapshot itself writes when it is saved.
//   Anything else (more marks, the level finished, the entry deleted, a result synced in) means newer progress,
//   and the newer progress wins.
//
// Why (b): the flush step of a restore writes the normal save from the adopted snapshot. That write is a pure function of the
// snapshot, so it produces exactly mark (b), every time. A crash between that flush and the delete of the key
// therefore leaves an entry that still passes, and the next launch restores again instead of mistaking the restore's
// own write for the player playing on. Mark (b) also loses nothing by definition: the saved entry and the parked
// game hold the same squares, puffs, hints and whole seconds.
//
// The normal save cannot speak for a board it never holds (a replay, a tester jump). For those, and for any board,
// the live store is checked too: a live board of the same level or date whose saved form differs from the parked
// game's is the newer one.
import type { Play } from '../../core/board';
import type { SaveV2, SavedLevel } from '../../platform/saveTypes';
import { keyOf, tableOf } from '../store/progress';
import type { GameSnapshot, GameStore, Screen } from '../store/types';
import { canonical, fnv1a, type ParkedGame } from './parkedSnapshot';

/** The mark when the normal save holds no in-progress entry for the board. */
export const NO_ENTRY = 'none';

type Board = Pick<GameSnapshot, 'mode' | 'level' | 'date'>;
type Progress = Pick<SavedLevel, 'puzzle' | 'marks' | 'hearts' | 'hintsUsed' | 'elapsed'>;

/** Only what a game in progress writes is marked, so keys a later version adds to an entry do not change it. */
function markOf({ puzzle, marks, hearts, hintsUsed, elapsed }: Progress): string {
  return fnv1a(canonical({ puzzle, marks, hearts, hintsUsed, elapsed }));
}

/** The mark of the normal save's in-progress entry for the board, or 'none'. A finished entry is not in progress. */
export function savedMark(save: SaveV2, board: Board): string {
  const table = board.mode === null ? null : tableOf(board.mode);
  const key = board.mode === null ? null : keyOf(board.mode, board.level, board.date);
  const entry = table === null || key === null ? undefined : save[table][key];
  return !entry || entry.done ? NO_ENTRY : markOf(entry);
}

/** The mark of the entry this game writes when it is saved (the same fields as store/progress.ts withProgress). */
export function ownMark(play: Play | null, elapsedMs: number): string {
  if (!play) return NO_ENTRY;
  return markOf({ puzzle: play.puzzle, marks: play.marks, hearts: play.puffs, hintsUsed: play.hintsUsed, elapsed: Math.floor(elapsedMs / 1000) });
}

/**
 * True when the parked game is older than what the player has now, so it must not be put back.
 * Call it after the store's pending save has been written, so the normal save is up to date.
 */
export function superseded(store: GameStore, snapshot: ParkedGame): boolean {
  if (snapshot.play === null) return false; // only the screen stack was parked: there is no board to be older
  const own = ownMark(snapshot.play, snapshot.elapsedMs);
  const saved = savedMark(store.save.peek(), snapshot);
  if (saved !== snapshot.saveMark && saved !== own) return true;
  const live = store.play.peek();
  const sameBoard = live !== null && store.mode.peek() === snapshot.mode && store.level.peek() === snapshot.level && store.date.peek() === snapshot.date;
  return sameBoard && ownMark(live, store.elapsedMs.peek()) !== own;
}

/**
 * The screen stack to go back to when the parked board is not put back. The parked stack is still good when it does
 * not show the board, or when a solo board is live (the newer game). Otherwise only the screens under the board stay.
 */
export function navWithoutBoard(store: GameStore, stack: readonly Screen[]): Screen[] {
  const at = stack.indexOf('play');
  const mode = store.mode.peek();
  const soloLive = store.play.peek() !== null && (mode === 'campaign' || mode === 'daily');
  if (at < 0 || soloLive) return [...stack];
  const under = stack.slice(0, at);
  return under.length > 0 ? under : ['home'];
}

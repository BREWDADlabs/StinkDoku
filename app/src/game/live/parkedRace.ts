// A parked game and a Daily Race at launch. The order, made explicit:
//
//   1. boot.ts launchGame: when the save holds a race started today and not finished (`raceWaiting`), the parked
//      game is NOT restored at launch. A race is on the server's clock and is never paused, so it goes first.
//   2. boot.ts then calls resumeRace, and gives its answer to afterBootRace below:
//        resumed      the race is on the board. The parked game stays parked (restore itself answers 'timed' while
//                     a race is running) and is put back when the race is over (store.race goes back to null).
//        not resumed  and a race was waiting (no network, another day's board): the parked game is put back now.
//        not resumed  and no race was waiting: launch has already dealt with the parked game. Nothing to do.
//
// So a restored parked game is never replaced by a race behind the player's back, and a race is never covered by
// a parked game.
import type { Nav } from '../nav';
import type { GameStore } from '../store/types';
import type { Parking } from './parked';

export interface AfterBootRace {
  /** What resumeRace answered. */
  resumed: boolean;
  /** Whether a race was waiting at launch, so launch left the parked game alone. */
  waiting: boolean;
  store: GameStore;
  nav: Nav;
  parked: Parking;
  /** The signals `effect` (passed in so this file has no timing of its own). */
  watch: (fn: () => void) => () => void;
}

export function afterBootRace({ resumed, waiting, store, nav, parked, watch }: AfterBootRace): void {
  if (!resumed) {
    if (waiting) void parked.restore();
    return;
  }
  nav.reset('play');
  // The watcher fires once, when the race is over, and is then stopped (after its first run it can stop itself).
  let over = false;
  let stop: (() => void) | null = null;
  stop = watch(() => {
    if (over || store.race.value !== null) return;
    over = true;
    stop?.();
    void parked.restore(); // 'none' when nothing is parked
  });
  if (over) stop();
}

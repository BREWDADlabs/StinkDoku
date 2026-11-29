// Setting a solo game aside for a friend match and putting it back (Friends Live).
// `capture` takes all of the game; `adopt` installs a snapshot straight into the signals. Adopt never goes through
// startPlay, restorePlay or restoreState: those rebuild a board from the saved entry, which keeps only the marks,
// puffs, hints and whole seconds. Everything startPlay sets is set here from the snapshot instead:
//   play, mode, level, date, paused, elapsedMs  from the snapshot;
//   hint                                        from the snapshot (startPlay clears it);
//   win, race                                   null (park refuses while either is set, so they were null);
//   relaxed                                     inside play (startPlay reads the setting; the snapshot keeps what the board had);
//   the loss counts                             from the snapshot (they live outside the signals, in the runtime);
//   the clock                                   stopped, because the game is held until the player taps the cover.
// The save, extras and settings signals are not touched: they have their own storage keys.
import type { Runtime } from './runtime';
import type { GameSnapshot, GameStore } from './types';

type ParkActions = Pick<GameStore, 'parkBlock' | 'capture' | 'adopt' | 'hold'>;

const isSolo = (mode: string | null): mode is 'campaign' | 'daily' => mode === 'campaign' || mode === 'daily';

function block(rt: Runtime): 'timed' | 'finished' | null {
  const { s } = rt;
  const play = s.play.value;
  if (s.race.value !== null) return 'timed'; // a race runs on the server's clock, whatever board is open
  if (!play) return null;
  if (!isSolo(s.mode.value)) return 'timed';
  return play.done || s.win.value !== null ? 'finished' : null;
}

function capture(rt: Runtime): GameSnapshot {
  const { s } = rt;
  if (block(rt) !== null) throw new Error('This game cannot be set aside');
  rt.clock.stop();
  rt.saveNow(); // brings play.elapsedMs up to the clock and writes the normal save, the second copy
  const play = s.play.value;
  s.held.value = play !== null;
  const mode = s.mode.value;
  return {
    mode: play && isSolo(mode) ? mode : null,
    level: play ? s.level.value : null,
    date: play ? s.date.value : null,
    paused: play ? s.paused.value : false,
    elapsedMs: play ? s.elapsedMs.value : 0,
    play: play ? { ...play, lastTap: null } : null,
    hint: play ? s.hint.value : null,
    losses: { ...rt.losses },
  };
}

function adopt(rt: Runtime, snap: GameSnapshot): void {
  const { s } = rt;
  if (rt.persister.pending()) rt.saveNow(); // the outgoing game's last change is not lost
  rt.clock.stop();
  s.race.value = null;
  s.win.value = null;
  s.mode.value = snap.mode;
  s.level.value = snap.level;
  s.date.value = snap.date;
  s.paused.value = snap.paused;
  s.elapsedMs.value = snap.elapsedMs;
  s.play.value = snap.play ? { ...snap.play, lastTap: null } : null;
  s.hint.value = snap.play ? snap.hint : null;
  for (const key of Object.keys(rt.losses)) delete rt.losses[Number(key)];
  Object.assign(rt.losses, snap.losses);
  s.held.value = snap.play !== null;
  rt.refreshClock();
}

export function parkActions(rt: Runtime): ParkActions {
  return {
    parkBlock: () => block(rt),
    capture: () => capture(rt),
    adopt: (snapshot) => adopt(rt, snapshot),
    hold(on) {
      rt.s.held.value = on && rt.s.play.value !== null;
      if (!on) rt.touch(); // the dragons are awake when the player comes back
      rt.refreshClock();
    },
  };
}

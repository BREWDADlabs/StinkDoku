// The store's moving parts: the signals, the clock, the debounced saver and the shared helpers.
import { signal } from '@preact/signals';
import type { Play } from '../../core/board';
import type { FeedbackEvent } from '../../core/feedback';
import { coachStep } from '../../core/coach';
import type { Hint } from '../../core/hints';
import { IDLE_PAUSE_MS, type Mode } from '../../core/pause';
import { SLEEP_AFTER_MS, YAWN_AFTER_MS } from '../../brand/animMath';
import { createClock, type Clock } from './clock';
import { createPersister, type Persister } from './persist';
import { keyOf, withProgress } from './progress';
import type { SaveV2 } from '../../platform/saveTypes';
import type { GameStore, Persistence, RaceInfo } from './types';
import type { WinState } from './win';

export interface Runtime {
  s: Pick<GameStore, 'screen' | 'play' | 'mode' | 'level' | 'date' | 'save' | 'extras' | 'settings' | 'online' | 'paused' | 'elapsedMs' | 'asleep' | 'events' | 'hint' | 'win' | 'race' | 'held'>;
  now: () => number;
  persistence: Persistence;
  persister: Persister;
  clock: Clock;
  visible(): boolean;
  setVisibleFlag(v: boolean): void;
  over(): boolean;
  /** Writes the game in progress now (cancelling a pending debounced write). */
  saveNow(): void;
  /** Starts or stops the clock to match the game: it runs only for a visible, unfinished, unheld game that is not paused (a race also runs while paused). */
  refreshClock(): void;
  /** Notes that the player just did something: the dragons wake up and the sleep countdown starts again. */
  touch(): void;
  /** Publishes the feedback events of an action. */
  emit(items: FeedbackEvent[]): void;
  /** Losses per campaign level since the app started (used for the Skip button). */
  losses: Record<number, number>;
  /** Set by the store: called with the clock time that ran since the last touch, once that reaches IDLE_PAUSE_MS. */
  idle: { fn: ((ranMs: number) => void) | null };
}

function createSignals(p: Persistence): Runtime['s'] {
  return {
    screen: signal<GameStore['screen']['value']>('home'),
    play: signal<Play | null>(null),
    mode: signal<Mode | null>(null),
    level: signal<number | null>(null),
    date: signal<string | null>(null),
    save: signal(p.loadSave()),
    extras: signal(p.loadExtras()),
    settings: signal(p.loadSettings()),
    online: signal({ reachable: true }),
    paused: signal(false),
    elapsedMs: signal(0),
    asleep: signal(false),
    events: signal({ seq: 0, items: [] }),
    hint: signal<Hint | null>(null),
    win: signal<WinState | null>(null),
    race: signal<RaceInfo | null>(null),
    held: signal(false),
  };
}

/**
 * A race in progress is saved under save.race[date]. The field names are part of the save format and must not change.
 * A finished board is saved too until its result is sent (a reload then sends it); once sent the entry says done.
 */
function saveRace(s: Runtime['s'], p: Persistence): void {
  const play = s.play.value;
  const race = s.race.value;
  if (!play || !race || s.save.value.race[race.date]?.done) return;
  const entry = { startedAt: race.startedAt, serverOffset: race.serverOffset, marks: [...play.marks], hearts: play.puffs, hintsUsed: play.hintsUsed, mistakes: race.mistakes + (play.wrongs ?? 0), done: false, ...(race.logOk ? { log: race.log.map((e) => [...e] as [number, number, string]) } : {}) };
  s.save.value = { ...s.save.value, race: { ...s.save.value.race, [race.date]: entry } };
  p.writeSave(s.save.value);
}

/** The save with the solo game in progress written into it, or null when there is nothing to write. */
function progressSave(s: Runtime['s']): SaveV2 | null {
  const play = s.play.value;
  const mode = s.mode.value;
  if (!play || !mode) return null;
  // A tester's jump above the unlocked level is never saved: the saved board would make that level open already solved later.
  if (mode === 'campaign' && (s.level.value ?? 0) > s.save.value.unlocked) return null;
  const key = keyOf(mode, s.level.value, s.date.value);
  return key === null ? null : withProgress(s.save.value, mode, key, play, s.elapsedMs.value);
}

/** Writes the game in progress (a level, a daily or a race) into the save. */
function saveProgress(s: Runtime['s'], p: Persistence): void {
  if (s.mode.value === 'race') return saveRace(s, p);
  const next = progressSave(s);
  if (!next) return;
  s.save.value = next;
  p.writeSave(next);
}

/** How often the clock alone writes the save: each time it passes a multiple of this many seconds. */
export const CLOCK_SAVE_SECONDS = 5;

/**
 * Keeps the stored play time near the clock while nothing is touched: called when the clock passes a multiple of
 * CLOCK_SAVE_SECONDS. A move, a pause, a hide and a win each write at once, but an app that is killed outright while
 * the player is thinking (a crash, a force stop, a flat battery) gets none of those, and would come back with the clock
 * at the last move. With this it loses at most CLOCK_SAVE_SECONDS seconds of clock and never a move. The interval is not
 * shorter because each write rewrites the whole save (and on a phone crosses into the native storage plugin): once a
 * second would be about 15 MB of flash writes an hour for a board nobody is touching.
 * Only storage is written. The save signal is left as it is, so the things that watch it (badges, the reminder, the
 * score board) do not run for a change that means nothing to them; the next move or pause updates the signal, and
 * every way out of a game goes through one of those. A race keeps its time on the server.
 */
function saveClock(s: Runtime['s'], p: Persistence, persister: Persister): void {
  if (persister.pending()) return; // a move's own save is about to carry the time
  const next = progressSave(s);
  if (next) p.writeSave(next);
}

/** A coached board (tutorial levels): the player is reading the coach card under the board, so no bubble lands on it. */
function coached(s: Runtime['s']): boolean {
  const play = s.play.value;
  return s.mode.value === 'campaign' && play !== null && coachStep(s.level.value, play) !== null;
}

/** A long think: no play for YAWN_AFTER_MS (but not yet asleep) on a campaign or daily board, and no hint open (the player is reading it). */
function yawnDue(s: Runtime['s'], idleMs: number): boolean {
  const mode = s.mode.value;
  return idleMs > YAWN_AFTER_MS && idleMs <= SLEEP_AFTER_MS && (mode === 'campaign' || mode === 'daily') && !s.hint.value && !coached(s);
}

/** Tells the screen to yawn; returns true (the yawn is spent until the next play). */
function yawn(s: Runtime['s']): true {
  s.events.value = { seq: s.events.value.seq + 1, items: [{ type: 'yawn' }] };
  return true;
}

/** The clock moves by what passed; a race instead follows the server's clock, wherever the app has been. */
function advance(s: Runtime['s'], nowMs: number, delta: number): void {
  const race = s.race.value;
  s.elapsedMs.value = race ? Math.max(0, nowMs + race.serverOffset - race.startedAt) : s.elapsedMs.value + delta;
}

export function createRuntime(o: { persistence: Persistence; now?: () => number }): Runtime {
  const now = o.now ?? ((): number => Date.now());
  const p = o.persistence;
  const s = createSignals(p);
  let visible = true;
  let lastTouch = now();
  let yawned = false; // a yawn once per idle stretch
  let ranSinceTouch = 0; // clock time since the last touch: time the app was hidden or paused is not in it
  const idle: Runtime['idle'] = { fn: null };
  const over = (): boolean => Boolean(s.play.value?.done || s.play.value?.lost);
  const writeProgress = (): void => saveProgress(s, p);
  const persister = createPersister(writeProgress);
  const clock = createClock({
    now,
    onTick(delta) {
      const slot = Math.floor(s.elapsedMs.value / (CLOCK_SAVE_SECONDS * 1000));
      advance(s, now(), delta);
      ranSinceTouch += delta;
      if (now() - lastTouch > SLEEP_AFTER_MS) s.asleep.value = true;
      if (!yawned && yawnDue(s, now() - lastTouch)) yawned = yawn(s);
      if (ranSinceTouch >= IDLE_PAUSE_MS) idle.fn?.(ranSinceTouch);
      if (Math.floor(s.elapsedMs.value / (CLOCK_SAVE_SECONDS * 1000)) !== slot) saveClock(s, p, persister);
    },
  });
  return {
    s,
    losses: {},
    idle,
    now,
    persistence: p,
    persister,
    clock,
    visible: () => visible,
    setVisibleFlag(v) {
      visible = v;
    },
    over,
    saveNow() {
      persister.cancel();
      if (s.play.value) s.play.value = { ...s.play.value, elapsedMs: s.elapsedMs.value };
      writeProgress();
    },
    refreshClock() {
      const runs = s.play.value && !over() && visible && !s.held.value && (!s.paused.value || s.mode.value === 'race');
      if (runs) clock.start();
      else clock.stop();
    },
    touch() {
      lastTouch = now();
      ranSinceTouch = 0;
      yawned = false;
      s.asleep.value = false;
    },
    emit(items) {
      if (items.length > 0) s.events.value = { seq: s.events.value.seq + 1, items };
    },
  };
}

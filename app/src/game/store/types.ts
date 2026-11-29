import type { Signal } from '@preact/signals';
import type { Play } from '../../core/board';
import type { FeedbackEvent } from '../../core/feedback';
import type { Hint } from '../../core/hints';
import type { Mode } from '../../core/pause';
import type { Puzzle } from '../../core/puzzle';
import type { Extras, SaveV2, Settings } from '../../platform/saveTypes';
import type { WinState } from './win';

export type Screen =
  | 'home' | 'play' | 'levels' | 'daily' | 'friends' | 'h2h' | 'settings' | 'stats' | 'scrapbook' | 'family' | 'school';

/** The events from the latest board action; `seq` changes on every action so each one can be reacted to once. */
export interface FeedbackBatch {
  seq: number;
  items: FeedbackEvent[];
}

/** The ranked daily race in progress: the server's clock decides the time, so it keeps running even when the app is away. */
export interface RaceInfo {
  date: string;
  /** Server time (ms) the race started. */
  startedAt: number;
  /** Server time minus this device's time (ms). */
  serverOffset: number;
  /** The start token the result is submitted with (null until the server gave one). */
  token: string | null;
  /** Wrong dragons in earlier tries of this race; the current try's are on play.wrongs. */
  mistakes: number;
  /** Every dragon tried ('d') and hint taken ('h') with the ms since the start, sent with the result. */
  log: [number, number, 'd' | 'h'][];
  /** False for a race resumed after a restart: its early moves are gone, so no log is sent. */
  logOk: boolean;
}

export interface OnlineState {
  /** False when the last server call could not reach the network. */
  reachable: boolean;
}

/** What the store needs to read and write the device data (platform/save.ts in the app, fakes in tests). */
export interface Persistence {
  loadSave(): SaveV2;
  writeSave(save: SaveV2, opts?: { reset?: boolean }): boolean;
  loadSettings(): Settings;
  writeSettings(settings: Settings): boolean;
  loadExtras(): Extras;
  writeExtras(extras: Extras): boolean;
}

export interface StartOptions {
  mode: Mode;
  puzzle: Puzzle;
  level?: number;
  date?: string;
}

/**
 * The whole of a solo game, as it is set aside for a friend match and put back after it (Friends Live).
 * Which store fields are in here and which are not, with the reasons: game/live/parkedFields.ts.
 */
export interface GameSnapshot {
  /** Only campaign and daily games are set aside; null when no board was open. */
  mode: 'campaign' | 'daily' | null;
  level: number | null;
  date: string | null;
  /** The pause flag as it was. */
  paused: boolean;
  /** The clock, stopped first. */
  elapsedMs: number;
  /** The whole board with `lastTap` cleared and `elapsedMs` equal to the clock; null when no board was open. */
  play: Play | null;
  /** The hint on screen. */
  hint: Hint | null;
  /** Losses per campaign level since the app started. */
  losses: Record<number, number>;
}

export interface GameStore {
  screen: Signal<Screen>;
  play: Signal<Play | null>;
  mode: Signal<Mode | null>;
  level: Signal<number | null>;
  date: Signal<string | null>;
  save: Signal<SaveV2>;
  extras: Signal<Extras>;
  settings: Signal<Settings>;
  online: Signal<OnlineState>;
  paused: Signal<boolean>;
  /** The running clock in ms (updated every 250 ms; `play.elapsedMs` is synced on pause and save). */
  elapsedMs: Signal<number>;
  asleep: Signal<boolean>;
  /** What the latest action meant to the player (sounds, haptics, toasts and effects react to it). */
  events: Signal<FeedbackBatch>;
  /** The hint on screen, or null. Cleared by any change to the board. */
  hint: Signal<Hint | null>;
  /** The win in progress (flames, times, milestone), or null. Cleared when another game starts. */
  win: Signal<WinState | null>;
  /** The daily race in progress, or null. */
  race: Signal<RaceInfo | null>;
  /**
   * True while the solo game is frozen for a friend match: from a park until the tap on the "Welcome back" cover
   * after it is restored. The clock is stopped and the board ignores input. It is not `paused`, which keeps its own value.
   */
  held: Signal<boolean>;
  go(screen: Screen): void;
  startPlay(o: StartOptions): void;
  /**
   * `at` is when the finger went down, on the pointer events' clock (left out for a key or a screen reader: the store's
   * own clock is used). A double-tap is only checked against the tap before it, so the two must share one clock.
   */
  tap(index: number, at?: number): void;
  doubleTap(index: number, at?: number): void;
  longPress(index: number): void;
  paintCells(cells: number[], mode: 'x' | 'erase'): void;
  undo(): void;
  redo(): void;
  /** Counts a hint (the hint itself comes from core/hints). Returns false when none are left. */
  useHint(): boolean;
  /** Shows the next teaching hint (counts once; asking again while it is on screen shows the same one). A hint never places a dragon. */
  showHint(): Hint | null;
  dismissHint(): void;
  /** Mark it for me: scratches the squares the hint crosses out (or clears the claw it points at). Returns false when there is nothing to mark. */
  markHint(): boolean;
  pause(): void;
  resume(): void;
  restart(): void;
  /** Second wind (campaign, once per attempt): a lost game goes on with one puff. Returns false when not allowed. */
  secondWind(): boolean;
  /** Try again after a loss: a fresh board with full puffs. */
  tryAgain(): void;
  /** Skip a lost level (after 2 losses, never levels 1-3): unlocks the next level and returns its number, or null. */
  skipLevel(): number | null;
  /** Skip the tutorial: opens the level shown as "Level 1" (stored level 11) and returns its stored number. The tutorial stays on the map. */
  skipTutorial(): number;
  /** How many times this level was lost since the app started. */
  lossCount(level?: number): number;
  /** Any play on the board keeps the dragons awake. */
  touch(): void;
  /** Called by the shell when the page or app goes to the background (false) or comes back (true). */
  setVisible(visible: boolean): void;
  updateSettings(patch: Partial<Settings>): void;
  updateExtras(change: (extras: Extras) => Extras): void;
  /**
   * Replaces the save (a sync reply, a reset) and writes it. The game in progress is not touched.
   * `reset: true` is for Reset progress: it lets the write clear the race days, which a normal write always keeps.
   */
  updateSave(change: (save: SaveV2) => SaveV2, opts?: { reset?: boolean }): void;
  /** Replaces the settings as given, keeping their own settingsUpdatedAt (a sync reply). */
  setSettings(next: Settings): void;
  /** Sets or clears the race (its clock and saved progress follow it). */
  setRace(race: RaceInfo | null): void;
  /** Changes the board in play without saving (a race resumed from the save). */
  patchPlay(change: (play: Play) => Play): void;
  flush(): void;
  /** Why the game cannot be set aside right now: a race or a match ('timed'), a board just won ('finished'), or null. Changes nothing. */
  parkBlock(): 'timed' | 'finished' | null;
  /** Stops the clock, brings the board's clock copy up to date, writes the normal save, holds the game and returns all of it. */
  capture(): GameSnapshot;
  /** Installs a snapshot straight into the signals and holds it. It never starts a level and never reads the saved entry. */
  adopt(snapshot: GameSnapshot): void;
  /** Sets or ends the hold. Ending it is the tap on the "Welcome back" cover: the game goes on exactly as its own state says. */
  hold(on: boolean): void;
  dispose(): void;
}

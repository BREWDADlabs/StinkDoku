// The shapes of everything the client persists. SaveV2, Settings and DeviceCreds match what the old client
// (test/legacy) writes, field for field, and players' devices hold saves in that shape: do NOT add, rename or
// move any field in them, and do not add a version field. Unknown fields are kept on write (each type has an
// index signature).
import type { Puzzle } from '../core/puzzle';
import type { Stats } from '../core/progress';

/** A level or daily entry: finished (done, stars, seconds) or in progress (puzzle, marks, hearts, ...). */
export interface SavedLevel {
  done?: boolean;
  stars?: number;
  seconds?: number | null;
  puzzle?: Puzzle;
  marks?: number[];
  hearts?: number;
  hintsUsed?: number;
  elapsed?: number;
  [key: string]: unknown;
}

/** A Daily Race entry for one date. */
export interface SavedRace {
  startedAt?: number;
  serverOffset?: number;
  marks?: number[];
  hearts?: number;
  hintsUsed?: number;
  mistakes?: number;
  done?: boolean;
  /** The race's move log so far ([ms since the start, square, 'd' | 'h']); absent in a race saved by an older app. */
  log?: [number, number, string][];
  [key: string]: unknown;
}

/** Key `stinky-dragons-v2`. */
export interface SaveV2 {
  unlocked: number;
  levels: Record<string, SavedLevel>;
  daily: Record<string, SavedLevel>;
  streak: number;
  lastDaily: string;
  race: Record<string, SavedRace>;
  raceResult: Record<string, unknown> | null;
  stats: Stats;
  progressUpdatedAt: number;
  syncedStats: Stats;
  campaignVersion?: number;
  progressReset?: number;
  resetPending?: boolean;
  [key: string]: unknown;
}

/** Key `stinky-dragons-settings-v2`. */
export interface Settings {
  sound: boolean;
  autoShade: boolean;
  patterns: boolean;
  haptics: boolean;
  theme: 'light' | 'dark' | 'system';
  dailyReminder: boolean;
  dailyReminderTime: string;
  settingsUpdatedAt: number;
  [key: string]: unknown;
}

/** Key `stinky-dragons-device-v1`. */
export interface DeviceCreds {
  deviceId: string;
  deviceKey: string;
  nickname: string;
  [key: string]: unknown;
}

/** Key `stinky-dragons-extra-v1`: this client's own local-only data. Never inside the save the old client reads. */
export interface Extras {
  v: 1;
  scenes: Record<string, { first: string; level: number | null }>;
  lessons: string[];
  badges: Record<string, string>;
  /**
   * Correct dragons placed, by the colored area's palette index (0-based). Ten entries: index 9 belonged to a tenth
   * dragon that older builds had, and is only read now (core/scrapbook.ts adds it to index 7). Older builds read the
   * same array.
   */
  dragonCounts: number[];
  attempts: Record<string, number>;
  prefs: {
    /** Not read: the game has no tool switch. Kept so saves written by older builds, which had one, still load. */
    tool: 'tap' | 'switch';
    leftHanded: boolean;
    textSize: 'normal' | 'large';
    motion: 'system' | 'reduce' | 'full';
    /** Game sounds volume, 0 to 1. */
    volume: number;
    /** Music on or off, and its own volume, 0 to 1 (separate from the game sounds). */
    music: boolean;
    musicVolume: number;
    relaxed: boolean;
    /**
     * Friends Live: a copy of the two privacy switches, for display only. The server owns them (PUT /device/privacy).
     * Missing until the player has seen or changed them: online status then counts as off, challenges as on.
     */
    showOnline?: boolean;
    allowChallenges?: boolean;
  };
  /** Friends Live: the one-time note on the Friends screen (online status is off until you turn it on) was shown. */
  friendsNoteSeen?: boolean;
  /** The Friends room size picked last on this device (6 to 9). Device-local, never synced; missing means the default (core/h2hSize.ts). */
  h2hSize?: number;
  [key: string]: unknown;
}

export const SAVE_KEY = 'stinky-dragons-v2';
export const SETTINGS_KEY = 'stinky-dragons-settings-v2';
export const DEVICE_KEY = 'stinky-dragons-device-v1';
export const IDENTITY_LOST_KEY = 'stinky-identity-lost';
export const EXTRAS_KEY = 'stinky-dragons-extra-v1';
/** A copy of the old client's save, made once before this client first writes it. */
export const BACKUP_KEY = 'stinky-dragons-v2-backup';
export const corruptKey = (key: string): string => `${key}-corrupt`;

const zeroStats = (): Stats => ({ games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 });

/** Defaults in the same key order the old client used, so an unchanged save writes back byte-identical. */
export const defaultSave = (): SaveV2 => ({
  unlocked: 1,
  levels: {},
  daily: {},
  streak: 0,
  lastDaily: '',
  race: {},
  raceResult: null,
  stats: zeroStats(),
  progressUpdatedAt: 0,
  syncedStats: zeroStats(),
});

export const defaultSettings = (): Settings => ({
  sound: true,
  autoShade: true,
  patterns: false,
  haptics: true,
  theme: 'system',
  dailyReminder: false,
  dailyReminderTime: '17:00',
  settingsUpdatedAt: 0,
});

/** Length of a new `dragonCounts`: kept at ten so the saved shape is the one every build has written. */
export const DRAGON_COUNT_ENTRIES = 10;

export const defaultExtras = (): Extras => ({
  v: 1,
  scenes: {},
  lessons: [],
  badges: {},
  dragonCounts: Array<number>(DRAGON_COUNT_ENTRIES).fill(0),
  attempts: {},
  prefs: { tool: 'tap', leftHanded: false, textSize: 'normal', motion: 'system', volume: 1, music: true, musicVolume: 1, relaxed: false },
});

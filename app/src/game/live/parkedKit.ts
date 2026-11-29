// Fakes shared by the parked-game tests: a pretend device ("disk") with the normal save, the parked slot
// and the browser's Web Locks, and "tabs" (a store, a nav stack and a parking service) opened on it.
// Opening a second tab on the same disk is how the tests relaunch the app or run two tabs at once.
import type { Play } from '../../core/board';
import { defaultExtras, defaultSave, defaultSettings, type Extras, type SaveV2 } from '../../platform/saveTypes';
import { createNav, type Nav } from '../nav';
import { createGameStore } from '../store/store';
import type { GameSnapshot, GameStore, Persistence, Screen } from '../store/types';
import { createParking, type ParkedSlot, type Parking, type RestoreStep } from './parked';
import { createOwner, type LockManagerLike } from './parkedOwner';
import type { ParkedGame } from './parkedSnapshot';

/** What can go wrong with the parked slot. */
export interface SlotFaults {
  /** The write throws this (a full disk throws QuotaExceededError). */
  writeThrows?: unknown;
  /** The write stores nothing and says so. */
  writeFalse?: boolean;
  /** The write says it worked but this is what really got stored. */
  garble?: (text: string) => string;
  /** The key cannot be removed. */
  removeFails?: boolean;
  /** The text cannot be moved to the -stale key. */
  staleFails?: boolean;
}

export interface FakeLocks extends LockManagerLike {
  /** True while some tab holds the lock. */
  held(name: string): boolean;
}

/** navigator.locks with `ifAvailable`: the callback gets null when another holder has the lock. */
export function fakeLocks(): FakeLocks {
  const taken = new Set<string>();
  return {
    held: (name) => taken.has(name),
    async request(name, _options, callback) {
      if (taken.has(name)) return callback(null);
      taken.add(name);
      try {
        return await callback({ name });
      } finally {
        taken.delete(name);
      }
    },
  };
}

export interface Disk {
  save: SaveV2;
  extras: Extras;
  /** The text under stinky-dragons-parked-v1, or null. */
  parked: string | null;
  /** The text under stinky-dragons-parked-v1-corrupt, or null. */
  aside: string | null;
  /** The text under stinky-dragons-parked-v1-stale, or null. */
  stale: string | null;
  faults: SlotFaults;
  locks: FakeLocks;
  /** How many times the normal save was written. */
  saveWrites: number;
}

export function newDisk(o: { save?: SaveV2; extras?: Extras } = {}): Disk {
  return { save: o.save ?? defaultSave(), extras: o.extras ?? defaultExtras(), parked: null, aside: null, stale: null, faults: {}, locks: fakeLocks(), saveWrites: 0 };
}

export function persistenceOf(disk: Disk): Persistence {
  return {
    loadSave: () => disk.save,
    writeSave(save) {
      disk.save = save;
      disk.saveWrites += 1;
      return true;
    },
    loadSettings: defaultSettings,
    writeSettings: () => true,
    loadExtras: () => disk.extras,
    writeExtras(extras) {
      disk.extras = extras;
      return true;
    },
  };
}

export function slotOf(disk: Disk): ParkedSlot {
  return {
    read: async () => disk.parked,
    async write(text) {
      if (disk.faults.writeThrows !== undefined) throw disk.faults.writeThrows;
      if (disk.faults.writeFalse) return false;
      disk.parked = disk.faults.garble ? disk.faults.garble(text) : text;
      return true;
    },
    async remove() {
      if (disk.faults.removeFails) return false;
      disk.parked = null;
      return true;
    },
    async setAside(text) {
      disk.aside ??= text;
      disk.parked = null;
      return true;
    },
    async setStale(text) {
      if (disk.faults.staleFails) return false;
      disk.stale = text;
      disk.parked = null;
      return true;
    },
  };
}

export interface Tab {
  store: GameStore;
  nav: Nav;
  parking: Parking;
  /** Everything the parking service reported as an error. */
  errors: unknown[];
}

export interface TabOptions {
  tabId?: string;
  /** Pass null for a browser without navigator.locks. */
  locks?: LockManagerLike | null;
  /** Called after each restore step; throw from it to inject a crash. */
  afterStep?: (step: RestoreStep) => void;
}

let tabCount = 0;

/** Opens the app on the disk: a new store reading the normal save, a nav stack at Home, and its parking service. */
export function openTab(disk: Disk, o: TabOptions = {}): Tab {
  const store = createGameStore({ persistence: persistenceOf(disk) });
  const nav = createNav({ minimize: () => undefined });
  const errors: unknown[] = [];
  const owner = createOwner({ tabId: o.tabId ?? `tab-${++tabCount}`, locks: o.locks === undefined ? disk.locks : o.locks });
  const parking = createParking({ store, nav, slot: slotOf(disk), owner, recordError: (e) => errors.push(e), afterStep: o.afterStep });
  return { store, nav, parking, errors };
}

export function setStack(nav: Nav, stack: Screen[]): void {
  nav.stack.value = [...stack];
}

/** The snapshot now in the slot. Throws when there is none. */
export function parkedOn(disk: Disk): ParkedGame {
  if (disk.parked === null) throw new Error('nothing is parked');
  return JSON.parse(disk.parked) as ParkedGame;
}

/** Everything that must survive a park and a restore, read from a live store and nav, the way a test compares it. */
export interface Seen extends Omit<GameSnapshot, 'losses'> {
  nav: Screen[];
  /** The loss count of the level in play. */
  lossCount: number;
}

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Two fields of the board are read in their settled form: `lastTap` as null (a double-tap window cannot span a
 * match) and `play.elapsedMs` as the clock's value (it is only a copy of the clock, brought up to date on every save).
 */
export function see(tab: Tab): Seen {
  const play = tab.store.play.peek();
  const mode = tab.store.mode.peek();
  const elapsedMs = tab.store.elapsedMs.peek();
  return copy({
    mode: mode === 'campaign' || mode === 'daily' ? mode : null,
    level: tab.store.level.peek(),
    date: tab.store.date.peek(),
    paused: tab.store.paused.peek(),
    elapsedMs,
    play: play ? ({ ...play, lastTap: null, elapsedMs } satisfies Play) : null,
    hint: tab.store.hint.peek(),
    nav: tab.nav.stack.peek() ?? [],
    lossCount: tab.store.lossCount(),
  });
}

/** A campaign game in play (level 12 of 20 unlocked) with claws, an undo and a redo step, a used hint on screen and a running clock. */
export function runningGame(puzzle: Play['puzzle'], tick: (ms: number) => void, o: TabOptions = {}): { disk: Disk; tab: Tab } {
  const disk = newDisk({ save: { ...defaultSave(), unlocked: 20 } });
  const tab = openTab(disk, o);
  const { store } = tab;
  store.startPlay({ mode: 'campaign', puzzle, level: 12 });
  for (const cell of [1, 2, 8, 9]) store.tap(cell);
  store.undo();
  store.showHint();
  tick(4000);
  setStack(tab.nav, ['home', 'levels', 'play']);
  return { disk, tab };
}

/** A parked game whose restore put the game back but could not delete the key. */
export interface Kept {
  disk: Disk;
  tab: Tab;
  before: Seen;
  /** The parked text that the failed restore left in the slot. */
  text: string;
}

/** Parks the game, plays a match over it, and restores with a key that cannot be deleted: the game is back, the key is kept. */
export async function restoredButKept(game: { disk: Disk; tab: Tab }, match: Play['puzzle'], tick: (ms: number) => void): Promise<Kept> {
  const { disk, tab } = game;
  const before = see(tab);
  if (!(await tab.parking.park({ roomCode: 'ABC234' })).ok) throw new Error('the park failed');
  const text = disk.parked as string;
  playMatch(tab, match, tick);
  disk.faults.removeFails = true;
  const result = await tab.parking.restore();
  disk.faults.removeFails = false;
  if (result.status !== 'failed' || disk.parked !== text) throw new Error(`expected a failed restore that kept the key, got ${result.status}`);
  return { disk, tab, before, text };
}

/** The app is closed and opened again on the same device. */
export function relaunch(k: { disk: Disk; tab: Tab }): Tab {
  k.tab.store.dispose();
  k.tab.parking.dispose();
  return openTab(k.disk);
}

/** What a head-to-head match does to the store and the nav stack: a new board, marks, a clock, a finish, and back to Home. */
export function playMatch(tab: Tab, puzzle: Play['puzzle'], tick: (ms: number) => void): void {
  const { store, nav } = tab;
  nav.push('h2h');
  store.startPlay({ mode: 'h2h', puzzle, date: '2026-11-18' });
  nav.push('play');
  const cells = puzzle.n * puzzle.n;
  store.tap(1 % cells);
  store.tap(3 % cells);
  store.longPress(puzzle.solution[0] as number);
  tick(2500);
  store.patchPlay((p) => ({ ...p, marks: p.marks.map((m, i) => (i === cells - 1 ? 1 : m)) }));
  store.patchPlay((p) => ({ ...p, done: true }));
  nav.reset('home');
}

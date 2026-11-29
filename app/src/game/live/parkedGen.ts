// Seeded game states for the parked-game round-trip test. Each state is made by driving a real store with
// real actions (taps, swipes, right and wrong dragons, undo, redo, hints, the clock, pause), so every state is one a
// player can reach. The same index always gives the same state.
import { DRAGON } from '../../core/board';
import { levelPuzzle } from '../../core/levels';
import { practicePuzzle } from '../../core/practice';
import type { Puzzle } from '../../core/puzzle';
import { hashString, randIndex, rng } from '../../core/rng';
import { defaultExtras, defaultSave } from '../../platform/saveTypes';
import type { GameStore, Screen } from '../store/types';
import { newDisk, openTab, setStack, type Disk, type Tab } from './parkedKit';

export type Kind = 'campaign' | 'daily' | 'replay' | 'tester';
export const KINDS: readonly Kind[] = ['campaign', 'daily', 'replay', 'tester'];

const LEVELS = [12, 15, 40, 120, 300];
const DATES = ['2026-11-16', '2026-11-17', '2026-11-18'];
export const STACKS: readonly Screen[][] = [
  ['home', 'play'],
  ['play'],
  ['home', 'levels', 'play'],
  ['home', 'daily', 'play'],
  ['home', 'friends'],
  ['home', 'play', 'settings'],
  ['home'],
  ['home', 'stats', 'friends'],
];

const levelCache = new Map<number, Puzzle>();
const levelBoard = (level: number): Puzzle => levelCache.get(level) ?? (levelCache.set(level, levelPuzzle(level)), levelCache.get(level) as Puzzle);

export interface Scenario {
  index: number;
  kind: Kind;
  disk: Disk;
  tab: Tab;
}

type Random = () => number;

function start(index: number, kind: Kind, random: Random): { disk: Disk; tab: Tab } {
  const level = LEVELS[randIndex(random, LEVELS.length)] as number;
  const date = DATES[randIndex(random, DATES.length)] as string;
  const daily = kind === 'daily' || (kind === 'replay' && random() < 0.3);
  const save = defaultSave();
  save.unlocked = kind === 'tester' ? level - 5 : level + (kind === 'replay' ? 3 : 0);
  if (kind === 'replay') save[daily ? 'daily' : 'levels'][daily ? date : String(level)] = { done: true, stars: 2, seconds: 61 };
  const extras = defaultExtras();
  extras.prefs.relaxed = random() < 0.4;
  const disk = newDisk({ save, extras });
  const tab = openTab(disk, { tabId: `gen-${index}` });
  if (daily) tab.store.startPlay({ mode: 'daily', puzzle: practicePuzzle(), date }); // practice: the one fixed board
  else tab.store.startPlay({ mode: 'campaign', puzzle: levelBoard(level), level });
  return { disk, tab };
}

const solutionCell = (puzzle: Puzzle, row: number): number => row * puzzle.n + (puzzle.solution[row] as number);

function rightDragon(store: GameStore): void {
  const play = store.play.peek();
  if (!play) return;
  const { n } = play.puzzle;
  const open = [...Array(n).keys()].filter((row) => play.marks[solutionCell(play.puzzle, row)] !== DRAGON);
  if (open.length > 1) store.longPress(solutionCell(play.puzzle, open[0] as number)); // never the last one: a won board is not parked
}

function wrongDragon(store: GameStore, random: Random, last: boolean): void {
  const play = store.play.peek();
  if (!play) return;
  const { n } = play.puzzle;
  const rows = [...Array(n).keys()].filter((row) => play.marks[row * n + (((play.puzzle.solution[row] as number) + 1) % n)] !== DRAGON);
  const row = rows[randIndex(random, rows.length)] ?? 0;
  store.longPress(row * n + (((play.puzzle.solution[row] as number) + 1) % n));
  if (!store.play.peek()?.lost || (last && random() < 0.5)) return; // sometimes the "out of puff" sheet is what gets parked
  if (store.mode.peek() === 'campaign' && random() < 0.6 && store.secondWind()) return;
  store.tryAgain();
}

function step(store: GameStore, random: Random, tick: (ms: number) => void, last: boolean): void {
  const cells = (store.play.peek()?.puzzle.n ?? 4) ** 2;
  const r = random();
  if (r < 0.3) store.tap(randIndex(random, cells));
  else if (r < 0.4) store.paintCells([randIndex(random, cells), randIndex(random, cells), randIndex(random, cells)], 'x');
  else if (r < 0.5) rightDragon(store);
  else if (r < 0.62) wrongDragon(store, random, last);
  else if (r < 0.72) store.undo();
  else if (r < 0.8) store.redo();
  else if (r < 0.87) store.showHint();
  else if (r < 0.94) tick(250 * (1 + randIndex(random, 20)));
  else if (store.paused.peek()) store.resume();
  else store.pause();
}

/** Endings forced on a share of the states (out of puff, undo and redo steps, a hint on screen, paused) so each is sure to be covered. */
function ending(index: number, store: GameStore, random: Random): void {
  const cells = (store.play.peek()?.puzzle.n ?? 4) ** 2;
  if (store.play.peek()?.lost) return;
  store.resume();
  if (index % 20 === 7) {
    // Out of puff, with the sheet up, is a state too (a relaxed board cannot lose).
    for (let row = 0; row < 3 && !store.play.peek()?.lost; row++) wrongDragon(store, () => 0, true);
    if (store.play.peek()?.lost) return;
  }
  if (index % 3 === 0) {
    store.tap(randIndex(random, cells));
    store.tap(randIndex(random, cells));
    store.undo(); // leaves steps on both the undo and the redo stack
  }
  if (index % 5 === 1) store.showHint(); // a hint on screen
  if (index % 2 === 0) store.pause();
}

/** Game state number `index`. `tick` moves the test clock (the store's own timer runs on it). */
export function buildScenario(index: number, tick: (ms: number) => void): Scenario {
  const random = rng(hashString(`parked-${index}`));
  const kind = KINDS[index % KINDS.length] as Kind;
  const { disk, tab } = start(index, kind, random);
  const steps = 8 + randIndex(random, 50);
  for (let i = 0; i < steps; i++) {
    step(tab.store, random, tick, i === steps - 1);
    if (random() < 0.3) tick(250);
  }
  ending(index, tab.store, random);
  setStack(tab.nav, STACKS[randIndex(random, STACKS.length)] as Screen[]);
  return { index, kind, disk, tab };
}

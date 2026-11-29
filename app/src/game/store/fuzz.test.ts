// Thousands of random games against the real store, checked move for move against a second statement of the rules
// (fuzzModel.ts). Legal and illegal moves alike: taps, double-taps (quick and slow), dragons on any square, swipes,
// undo and redo, hints, pause, the app going away, restart, second wind, and leaving a game and coming back to it.
// After every move: the board is the one the rules give; a placed dragon is always a real one and never touches
// another; puffs stay between 0 and 3 and never go up except by second wind or a new try; the win is recorded exactly
// once, when and only when the board is solved; and the stats add up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyPuzzle } from '../../core/daily';
import type { Hint } from '../../core/hints';
import { levelPuzzle } from '../../core/levels';
import type { Puzzle } from '../../core/puzzle';
import { rng } from '../../core/rng';
import { starsFor } from '../../core/winning';
import { defaultExtras, defaultSave, defaultSettings, type Extras, type SaveV2 } from '../../platform/saveTypes';
import * as rules from './fuzzModel';
import { createGameStore, type GameStore, type Persistence } from './store';

type Kind = 'campaign' | 'tutorial' | 'relaxed' | 'daily';
interface Game {
  kind: Kind;
  puzzle: Puzzle;
  level?: number;
  date?: string;
  store: GameStore;
  model: rules.Model;
  disk: { save: SaveV2; extras: Extras };
  random: () => number;
  /** Wins recorded so far, and the best flames among them. */
  wins: number;
  best: number;
  /** The try in hand is a replay of a board already won: it is never saved, so coming back starts it again. */
  replay: boolean;
  /** How often this player aims at a real dragon square: careful players win, careless ones lose. */
  care: number;
  lostSeen: boolean;
  secondWinds: number;
  returns: number;
}

let clock = 5_000_000;
const now = (): number => clock;
const wait = (ms: number): void => {
  clock += ms;
  vi.advanceTimersByTime(ms);
};

function diskOf(kind: Kind): Game['disk'] {
  return { save: { ...defaultSave(), unlocked: 400 }, extras: { ...defaultExtras(), prefs: { ...defaultExtras().prefs, relaxed: kind === 'relaxed' } } };
}

function persistence(disk: Game['disk']): Persistence {
  return {
    loadSave: () => structuredClone(disk.save),
    writeSave: (save) => ((disk.save = structuredClone(save)), true),
    loadSettings: defaultSettings,
    writeSettings: () => true,
    loadExtras: () => structuredClone(disk.extras),
    writeExtras: (extras) => ((disk.extras = structuredClone(extras)), true),
  };
}

function open(g: Pick<Game, 'kind' | 'puzzle' | 'level' | 'date' | 'disk'>): GameStore {
  const store = createGameStore({ persistence: persistence(g.disk), now });
  store.startPlay({ mode: g.kind === 'daily' ? 'daily' : 'campaign', puzzle: g.puzzle, level: g.level, date: g.date });
  return store;
}

const BOARDS: [Kind, number | string][] = [['tutorial', 5], ['tutorial', 9], ['campaign', 20], ['campaign', 45], ['campaign', 70], ['campaign', 130], ['campaign', 300], ['relaxed', 30], ['relaxed', 90], ['daily', '2026-11-20'], ['daily', '2026-12-02'], ['daily', '2026-12-06']];

function newGame(index: number, seed: number): Game {
  const [kind, id] = BOARDS[index % BOARDS.length] as [Kind, number | string];
  const puzzle = typeof id === 'number' ? levelPuzzle(id) : dailyPuzzle(id);
  const base = { kind, puzzle, level: typeof id === 'number' ? id : undefined, date: typeof id === 'string' ? id : undefined, disk: diskOf(kind) };
  return { ...base, store: open(base), model: rules.newModel(puzzle, kind !== 'campaign' && kind !== 'daily'), random: rng(seed), wins: 0, best: 0, replay: false, care: [0.97, 0.9, 0.75, 0.5][seed % 4] as number, lostSeen: false, secondWinds: 0, returns: 0 };
}

/** A new try: full puffs, no hints, an empty board. The count of dragons placed goes on. */
const freshTry = (g: Game): void => void (g.model = rules.newModel(g.puzzle, g.model.forgiven, g.model.placed));

/** The game is left (saved as the app does when it goes away), the app is closed, and the game is opened again. */
function leaveAndReturn(g: Game): void {
  g.returns++;
  g.store.flush();
  g.store.dispose();
  g.store = open(g);
  if (g.replay || g.model.done || g.model.lost) {
    g.replay = g.replay || (g.model.done && g.kind !== 'daily'); // a won practice leaves nothing saved: the next practice game is resumed like any other
    freshTry(g);
  } else g.model = { ...g.model, undo: [], redo: [], lastTap: null, wrongs: g.kind === 'relaxed' ? g.model.wrongs : 0 }; // only the mistakes relaxed play let off are remembered
}

/** Whether the board takes input right now (not paused, not in the background). */
const live = (g: Game): boolean => !g.store.paused.value;

function hintMove(g: Game, roll: number): void {
  const { store, model } = g;
  if (roll < 0.5) {
    const open = store.hint.value !== null;
    const hint = store.showHint();
    const due = live(g) && !model.done && !model.lost && (open || model.hints < 3);
    expect(hint !== null, 'a hint is given exactly when one is due').toBe(due);
    if (hint && !open) model.hints++;
  } else if (roll < 0.8) {
    const hint: Hint | null = store.hint.value;
    store.markHint();
    if (!hint || !live(g)) return;
    if (hint.kind === 'fixMark') rules.tap(model, hint.cells[0] as number, clock);
    else if (!hint.placement) rules.paint(model, hint.cells, 'x');
  } else store.dismissHint();
}

function boardMove(g: Game, roll: number): void {
  const { store, model, random } = g;
  const cells = g.puzzle.n * g.puzzle.n;
  const cell = Math.floor(random() * cells);
  // A real dragon square that is still empty, when there is one.
  const waiting = g.puzzle.solution.map((col, row) => row * g.puzzle.n + col).filter((i) => model.marks[i] !== 2);
  const real = waiting[Math.floor(random() * waiting.length)] ?? cell;
  const target = random() < g.care ? real : cell; // mostly a real dragon square, so that games get finished
  const on = live(g);
  if (roll < 0.2) {
    store.tap(cell, clock);
    if (on) rules.tap(model, cell, clock);
  } else if (roll < 0.5) {
    // A double-tap: two taps on one square, in time or too slow.
    store.tap(target, clock);
    if (on) rules.tap(model, target, clock);
    wait(Math.floor(random() * (random() < 0.85 ? 350 : 1500)));
    store.doubleTap(target, clock);
    if (on) rules.doubleTap(model, target, clock);
  } else if (roll < 0.6) {
    store.longPress(target);
    if (on) rules.place(model, target);
  } else if (roll < 0.75) {
    const run = Array.from({ length: 1 + Math.floor(random() * 5) }, (_, k) => (cell + k) % cells);
    const mode = random() < 0.7 ? 'x' : 'erase';
    store.paintCells(run, mode);
    if (on) rules.paint(model, run, mode);
  } else if (roll < 0.9) {
    store.undo();
    if (on) rules.undo(model);
  } else {
    store.redo();
    if (on) rules.redo(model);
  }
}

function lifeMove(g: Game, roll: number): void {
  const { store, model } = g;
  if (roll < 0.2) store.pause();
  else if (roll < 0.45) store.resume();
  else if (roll < 0.55) {
    store.setVisible(false); // the app goes to the background: the game pauses itself
    wait(Math.floor(g.random() * 5000));
    store.setVisible(true);
  } else if (roll < 0.6) {
    const over = model.done || model.lost;
    if (roll < 0.58) store.restart();
    else store.tryAgain();
    g.replay = g.replay || (model.done && g.kind !== 'daily');
    if (roll < 0.58 && !over) rules.restart(model); // Restart keeps the puffs, hints and mistakes of a board in play
    else freshTry(g);
  } else if (roll < 0.9) {
    const took = store.secondWind();
    const due = g.kind !== 'daily' && model.lost && !model.secondWindUsed;
    expect(took, 'second wind is given exactly when it is due').toBe(due);
    if (due) {
      rules.secondWind(model);
      g.secondWinds++;
    }
  } else leaveAndReturn(g);
}

/** What must hold after every move. */
function check(g: Game, wonBefore: boolean, what: string): void {
  const play = g.store.play.value;
  const m = g.model;
  if (!play) throw new Error('no board');
  const here = `${g.kind} ${g.level ?? g.date}, after ${what}`;
  expect(rules.boardFaults(play.marks, g.puzzle, play.puffs, play.hintsUsed), here).toEqual([]);
  expect({ marks: play.marks.join(''), puffs: play.puffs, hints: play.hintsUsed, done: play.done, lost: play.lost, wrongs: play.wrongs ?? 0 }, here).toEqual(
    { marks: m.marks.join(''), puffs: m.puffs, hints: m.hints, done: m.done, lost: m.lost, wrongs: m.wrongs },
  );
  expect(play.done, here).toBe(g.puzzle.solution.every((col, row) => play.marks[row * g.puzzle.n + col] === 2));
  expect(play.lost, here).toBe(play.puffs === 0);
  expect(g.store.win.value !== null, `${here}: the win is on screen exactly while the board is solved`).toBe(play.done);
  if (play.done && !wonBefore) {
    const flames = g.kind === 'relaxed' ? Math.min(1, starsFor(m.puffs, m.hints)) : starsFor(m.puffs, m.hints);
    g.wins++;
    g.best = Math.max(g.best, flames);
    expect(g.store.win.value?.result.stars, here).toBe(flames);
  }
  const save = g.disk.save;
  if (g.kind === 'daily') {
    // Practice records nothing: no game, no dragon placed, no finished day, no streak.
    expect({ games: save.stats.games, wins: save.stats.wins, done: Boolean(save.daily[g.date as string]?.done), streak: save.streak }, `${here}: practice records nothing`).toEqual({ games: 0, wins: 0, done: false, streak: 0 });
    return;
  }
  const entry = save.levels[String(g.level)];
  expect(save.stats.games, `${here}: one game counted per win`).toBe(g.wins);
  expect(save.stats.wins, `${here}: one dragon counted per right dragon`).toBe(m.placed);
  expect(Boolean(entry?.done), here).toBe(g.wins > 0);
  if (g.wins > 0) expect(entry?.stars, `${here}: the best flames are kept`).toBe(g.best);
  expect(save.unlocked, here).toBe(400);
}

type Seen = { wins: number; losses: number; secondWinds: number; returns: number };

function playGame(index: number, seed: number, moves: number, seen: Seen): void {
  const g = newGame(index, seed);
  for (let turn = 0; turn < moves; turn++) {
    const wonBefore = g.model.done;
    const roll = g.random();
    const part = g.random();
    wait(Math.floor(g.random() * 700));
    const what = roll < 0.72 ? 'a board move' : roll < 0.84 ? 'a hint move' : 'a pause, restart, second wind or return';
    if (roll < 0.72) boardMove(g, part);
    else if (roll < 0.84) hintMove(g, part);
    else lifeMove(g, part);
    g.store.flush();
    const lostBefore = g.lostSeen;
    check(g, wonBefore, `move ${turn} (${what})`);
    g.lostSeen = g.model.lost;
    if (g.model.lost && !lostBefore) seen.losses++;
  }
  seen.wins += g.wins;
  seen.secondWinds += g.secondWinds;
  seen.returns += g.returns;
  g.store.dispose();
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 5_000_000;
});
afterEach(() => {
  vi.useRealTimers();
});

// FUZZ_ROUNDS=20 npx vitest run app/src/game/store/fuzz.test.ts runs more rounds (each round has its own seeds).
const ROUNDS = Number(process.env.FUZZ_ROUNDS ?? 2);

describe('the store against random play', () => {
  for (let round = 0; round < ROUNDS; round++) {
    it(`round ${round + 1}: 480 random games agree with the rules move for move`, () => {
      const seen = { wins: 0, losses: 0, secondWinds: 0, returns: 0 };
      for (let i = 0; i < 480; i++) playGame(i, 1000 * round + i + 1, 80, seen);
      // The random play really gets everywhere: boards are won and lost, second winds taken, games left and reopened.
      if (process.env.FUZZ_SHOW) console.log(seen);
      expect(seen.wins).toBeGreaterThan(150);
      expect(seen.losses).toBeGreaterThan(40);
      expect(seen.secondWinds).toBeGreaterThan(20);
      expect(seen.returns).toBeGreaterThan(300);
    }, 600_000);
  }
});

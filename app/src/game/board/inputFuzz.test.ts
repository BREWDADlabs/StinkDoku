// Random fingers on the board: presses, quick and slow double presses, swipes in every direction, swipes that lose the
// pointer, keys and screen-reader activations, fed to the real input controller and the real store. The result is
// checked after every gesture against the rules as a player knows them:
//   one tap scratches an empty square or takes a scratch off; two presses on one square within 400 ms (finger down to
//   finger down, nothing in between) try a dragon there; a swipe scratches or erases what it crosses and never places a
//   dragon; a dragon that is down is never moved by a finger.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import type { Puzzle } from '../../core/puzzle';
import { rng } from '../../core/rng';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import * as rules from '../store/fuzzModel';
import { createGameStore, type GameStore } from '../store/store';
import { createInputController, type InputController } from './input';

interface Hand {
  puzzle: Puzzle;
  store: GameStore;
  input: InputController;
  model: rules.Model;
  random: () => number;
  /** The last press that was a plain tap: the square and when the finger went down. */
  lastTap: { cell: number; down: number } | null;
}

let clock = 9_000_000;
const wait = (ms: number): void => {
  clock += ms;
  vi.advanceTimersByTime(ms);
};

function newHand(level: number, seed: number): Hand {
  const puzzle = levelPuzzle(level);
  const store = createGameStore({
    persistence: { loadSave: () => ({ ...defaultSave(), unlocked: 400 }), writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    now: () => clock,
  });
  store.startPlay({ mode: 'campaign', puzzle, level });
  return { puzzle, store, input: createInputController({ store }), model: rules.newModel(puzzle, false), random: rng(seed), lastTap: null };
}

/** A square to aim at: mostly a real dragon square that is still empty, so that dragons do get placed. */
function aim(h: Hand): number {
  const { n, solution } = h.puzzle;
  const waiting = solution.map((col, row) => row * n + col).filter((i) => h.model.marks[i] !== 2);
  const real = waiting[Math.floor(h.random() * waiting.length)];
  return real !== undefined && h.random() < 0.6 ? real : Math.floor(h.random() * n * n);
}

/** One press and lift on a square, with no movement. What it means depends on the press before it; true when it was the second press of a double press. */
function press(h: Hand, cell: number, held: number): boolean {
  const down = clock;
  h.input.pointer('down', cell, down);
  wait(held);
  h.input.pointer('up', cell, clock);
  const second = h.lastTap !== null && h.lastTap.cell === cell && down - h.lastTap.down <= 400;
  if (second) {
    rules.doubleTap(h.model, cell, down);
    h.lastTap = null;
  } else {
    rules.tap(h.model, cell, down);
    h.lastTap = { cell, down };
  }
  return second;
}

/** A finger dragged over a run of squares; sometimes the pointer is lost before it lifts. */
function swipe(h: Hand, start: number): void {
  const { n } = h.puzzle;
  const path = [start];
  const steps = 1 + Math.floor(h.random() * 6);
  for (let k = 0; k < steps; k++) {
    const at = path[path.length - 1] as number;
    const row = Math.floor(at / n);
    const col = at % n;
    const moves = [row > 0 ? at - n : -1, row + 1 < n ? at + n : -1, col > 0 ? at - 1 : -1, col + 1 < n ? at + 1 : -1].filter((i) => i >= 0);
    path.push(moves[Math.floor(h.random() * moves.length)] as number);
  }
  const startMark = h.model.marks[start];
  h.input.pointer('down', start, clock);
  for (const cell of path.slice(1)) {
    wait(20);
    h.input.pointer('move', cell, clock);
    if (h.random() < 0.3) h.input.pointer('move', cell, clock); // a second move on the same square changes nothing
  }
  if (h.random() < 0.2) h.input.cancel();
  h.input.pointer('up', path[path.length - 1] as number, clock);
  if (startMark !== 2) rules.paint(h.model, path, startMark === 0 ? 'x' : 'erase');
  h.lastTap = null;
}

/** Keys and the screen reader: no timing, so no double-tap. */
function keyOrReader(h: Hand, cell: number, roll: number): void {
  h.input.focused.value = cell;
  if (roll < 0.3) {
    h.input.key({ key: roll < 0.15 ? 'Enter' : ' ' }); // like a screen reader: empty gets a scratch, a scratch a dragon
    if (h.model.marks[cell] === 0) rules.tap(h.model, cell, clock);
    else if (h.model.marks[cell] === 1) rules.place(h.model, cell);
  } else if (roll < 0.5) {
    h.input.key({ key: 'x' });
    rules.tap(h.model, cell, clock);
  } else if (roll < 0.7) {
    h.input.key({ key: 'd' });
    rules.place(h.model, cell);
  } else {
    h.input.activate(cell); // a screen reader: empty gets a scratch, a scratch gets a dragon, a dragon is left alone
    if (h.model.marks[cell] === 0) rules.tap(h.model, cell, clock);
    else if (h.model.marks[cell] === 1) rules.place(h.model, cell);
  }
  // A key press is not a finger: the recognizer's own last tap is unchanged, but the board's double-tap window was
  // closed by the change, which the model already knows.
}

/** One random gesture. `mayPlace` is true only for the gestures that are allowed to put a dragon down. */
function oneGesture(h: Hand): { what: string; mayPlace: boolean } {
  const roll = h.random();
  const cell = aim(h);
  if (roll < 0.3) {
    const second = press(h, cell, Math.floor(h.random() * 150));
    return { what: second ? 'the second press of a double press' : 'a tap', mayPlace: second };
  }
  if (roll < 0.6) {
    // Two presses on one square: usually quick, sometimes too slow, sometimes with a long second hold.
    const first = press(h, cell, Math.floor(h.random() * 120));
    wait(Math.floor(h.random() * (h.random() < 0.8 ? 250 : 900)));
    const second = press(h, cell, Math.floor(h.random() * (h.random() < 0.8 ? 120 : 700)));
    return { what: 'two presses', mayPlace: first || second };
  }
  if (roll < 0.8) {
    swipe(h, cell);
    return { what: 'a swipe', mayPlace: false };
  }
  if (roll < 0.9) {
    keyOrReader(h, cell, h.random());
    return { what: 'a key or screen reader', mayPlace: true };
  }
  h.input.pointer('move', cell, clock); // a move or a lift with no finger down means nothing
  h.input.pointer('up', cell, clock);
  return { what: 'a stray move', mayPlace: false };
}

function playHand(level: number, seed: number, gestures: number): { dragons: number; wins: number } {
  const h = newHand(level, seed);
  let dragons = 0;
  for (let turn = 0; turn < gestures && !h.model.done && !h.model.lost; turn++) {
    wait(Math.floor(h.random() * (h.random() < 0.5 ? 300 : 1200)));
    const before = h.model.marks.filter((m) => m === 2).length;
    const { what, mayPlace } = oneGesture(h);
    const play = h.store.play.value;
    if (!play) throw new Error('no board');
    const here = `level ${level}, seed ${seed}, gesture ${turn} (${what})`;
    expect(rules.boardFaults(play.marks, h.puzzle, play.puffs, play.hintsUsed), here).toEqual([]);
    expect({ marks: play.marks.join(''), puffs: play.puffs, done: play.done, lost: play.lost, wrongs: play.wrongs ?? 0 }, here).toEqual(
      { marks: h.model.marks.join(''), puffs: h.model.puffs, done: h.model.done, lost: h.model.lost, wrongs: h.model.wrongs },
    );
    const after = play.marks.filter((m) => m === 2).length;
    if (!mayPlace) expect(after, `${here}: only a double press, the D key or the screen reader places a dragon`).toBeLessThanOrEqual(before);
    dragons += Math.max(0, after - before);
  }
  h.store.dispose();
  return { dragons, wins: h.model.done ? 1 : 0 };
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 9_000_000;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('random fingers on the board', () => {
  it('1,000 hands: every gesture does what the rules say, and nothing else', () => {
    let dragons = 0;
    let wins = 0;
    for (let i = 0; i < 1000; i++) {
      const out = playHand([12, 30, 70, 130, 200][i % 5] as number, 7000 + i, 120);
      dragons += out.dragons;
      wins += out.wins;
    }
    expect(dragons).toBeGreaterThan(2000); // the random hands do place dragons
    expect(wins).toBeGreaterThan(100); // and do finish boards
  }, 600_000);
});

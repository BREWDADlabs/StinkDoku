// A game left in the middle and opened again, on this build or a later one, and what a save may never do: give a
// puff back, lose a mistake, turn forgiven mistakes into three flames, or put a board on screen that cannot be won.
import { describe, expect, it } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type Extras, type SaveV2, type SavedLevel } from '../../platform/saveTypes';
import { restorePlay } from './progress';
import { createGameStore, type GameStore, type Persistence } from './store';

const LEVEL = 40; // 6x6
const P: Puzzle = levelPuzzle(LEVEL);
const real = (row: number): number => row * P.n + (P.solution[row] as number);
const wrong = (row: number): number => row * P.n + (((P.solution[row] as number) + 2) % P.n);
const blank = (): number[] => Array<number>(P.n * P.n).fill(0);

interface Disk {
  save: SaveV2;
  extras: Extras;
}
const disk = (relaxed = false, entry?: SavedLevel): Disk => ({
  save: { ...defaultSave(), unlocked: 100, levels: entry ? { [LEVEL]: entry } : {} },
  extras: { ...defaultExtras(), prefs: { ...defaultExtras().prefs, relaxed } },
});
function open(d: Disk): GameStore {
  const persistence: Persistence = {
    loadSave: () => structuredClone(d.save),
    writeSave: (save) => ((d.save = structuredClone(save)), true),
    loadSettings: defaultSettings,
    writeSettings: () => true,
    loadExtras: () => structuredClone(d.extras),
    writeExtras: (extras) => ((d.extras = structuredClone(extras)), true),
  };
  const store = createGameStore({ persistence });
  store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(LEVEL), level: LEVEL });
  return store;
}
/** Closes the app the kind way (the game is saved as it goes to the background) and opens the level again. */
const reopen = (store: GameStore, d: Disk): GameStore => {
  store.flush();
  store.dispose();
  return open(d);
};
const finish = (store: GameStore): void => P.solution.forEach((_, row) => store.longPress(real(row)));

describe('mistakes survive leaving the game', () => {
  it('a wrong dragon is on disk the moment it happens, so killing the app does not give the puff back', () => {
    const d = disk();
    const store = open(d);
    store.longPress(wrong(0));
    expect(store.play.value?.puffs).toBe(2);
    expect(d.save.levels[LEVEL]?.hearts).toBe(2); // no flush, no time passed
    expect(open(d).play.value?.puffs).toBe(2); // the app was killed and opened again
  });

  it('undo and redo never give back a puff, a hint or a mistake', () => {
    const store = open(disk());
    store.longPress(real(0));
    store.longPress(wrong(1));
    store.showHint();
    const before = { puffs: store.play.value?.puffs, hints: store.play.value?.hintsUsed, wrongs: store.play.value?.wrongs };
    expect(before).toEqual({ puffs: 2, hints: 1, wrongs: 1 });
    for (let i = 0; i < 5; i++) store.undo();
    expect(store.play.value?.marks.every((m) => m === 0)).toBe(true);
    for (let i = 0; i < 5; i++) store.redo();
    expect({ puffs: store.play.value?.puffs, hints: store.play.value?.hintsUsed, wrongs: store.play.value?.wrongs }).toEqual(before);
  });

  it('a wrong dragon that relaxed play let off keeps the try relaxed after the setting is switched off: one flame, not three', () => {
    const d = disk(true);
    let store = open(d);
    store.longPress(wrong(0));
    store.longPress(real(0));
    expect(store.play.value?.puffs).toBe(3);
    d.extras.prefs.relaxed = false; // switched off in Settings while away
    store = reopen(store, d);
    expect(store.play.value).toMatchObject({ relaxed: true, puffs: 3, wrongs: 1 });
    store = reopen(store, d); // and it stays so, however often the game is left
    finish(store);
    expect(store.win.value?.result.stars).toBe(1);
    expect(d.save.levels[LEVEL]).toMatchObject({ done: true, stars: 1 });
  });

  it('a relaxed try with no mistake in it is an ordinary try once the setting is off, and a restart keeps the puff it cost', () => {
    const d = disk(true);
    let store = open(d);
    store.longPress(real(0));
    d.extras.prefs.relaxed = false;
    store = reopen(store, d);
    expect(store.play.value?.relaxed).toBeUndefined();
    store.longPress(wrong(1));
    expect(store.play.value?.puffs).toBe(2);
    store.restart(); // the board is cleared, but the puff it cost stays spent
    store = reopen(store, d);
    expect(store.play.value).toMatchObject({ puffs: 2 });
    expect(d.save.levels[LEVEL]?.letOff).toBeUndefined();
    finish(store);
    expect(store.win.value?.result.stars).toBe(2);
  });
});

describe('saves from every build keep loading', () => {
  const marks = blank();
  marks[real(0)] = 2;
  marks[real(3)] = 2;
  marks[wrong(1)] = 1;
  // Builds 38, 42, 46 and 47 write the whole board; a second wind taken is written from build 38 on.
  const current: SavedLevel = { puzzle: P, marks, hearts: 2, hintsUsed: 1, elapsed: 75, done: false };

  it('builds 38 to 47: the game comes back as it was, second wind and all', () => {
    for (const entry of [current, { ...current, hearts: 1, secondWind: true }]) {
      const play = restorePlay(levelPuzzle(LEVEL), structuredClone(entry));
      expect(play).toMatchObject({ marks, puffs: entry.hearts, hintsUsed: 1, elapsedMs: 75_000, done: false, lost: false, secondWindUsed: entry.secondWind === true });
      expect(play.undo).toEqual([]);
    }
  });

  it('an entry of the first client, which kept only the board size, comes back when its marks fit this board', () => {
    const play = restorePlay(levelPuzzle(LEVEL), { puzzle: { n: P.n } as Puzzle, marks, hearts: 3, hintsUsed: 0, elapsed: 10, done: false });
    expect(play.marks).toEqual(marks);
  });

  it('a game saved on another board (a level whose board changed, as levels 251 to 1000 did before build 38) starts fresh', () => {
    const other = levelPuzzle(41);
    const otherMarks = blank();
    other.solution.forEach((col, row) => row < 3 && (otherMarks[row * other.n + col] = 2));
    // With the whole board saved, the boards are compared.
    expect(restorePlay(levelPuzzle(LEVEL), { puzzle: other, marks: otherMarks, hearts: 1, hintsUsed: 2, elapsed: 50, done: false })).toMatchObject({ marks: blank(), puffs: 3, hintsUsed: 0, elapsedMs: 0 });
    // With only the size saved, a dragon on a square that is not a dragon square here gives it away.
    expect(otherMarks.some((m, i) => m === 2 && i !== real(Math.floor(i / P.n)))).toBe(true);
    expect(restorePlay(levelPuzzle(LEVEL), { puzzle: { n: P.n } as Puzzle, marks: otherMarks, hearts: 1, hintsUsed: 2, elapsed: 50, done: false })).toMatchObject({ marks: blank(), puffs: 3 });
  });

  it('a finished level, a lost game and an empty entry each start a fresh board', () => {
    for (const entry of [{ done: true, stars: 2, seconds: 61 }, { ...current, hearts: 0 }, {}, undefined]) {
      expect(restorePlay(levelPuzzle(LEVEL), entry)).toMatchObject({ marks: blank(), puffs: 3, hintsUsed: 0, done: false, lost: false, secondWindUsed: false });
    }
  });
});

describe('a damaged save never puts a broken board on screen', () => {
  const marks = blank();
  marks[real(0)] = 2;
  const entry = (patch: Record<string, unknown>): SavedLevel => ({ puzzle: P, marks, hearts: 2, hintsUsed: 1, elapsed: 20, done: false, ...patch });

  it('puffs stay between 1 and 3, hints and the clock at zero or more', () => {
    for (const hearts of [99, 3.5, '2', null, Number.NaN]) expect(restorePlay(P, entry({ hearts })).puffs, String(hearts)).toBe(3);
    expect(restorePlay(P, entry({ hearts: -1 }))).toMatchObject({ puffs: 3, marks: blank() }); // read as a lost game: a fresh try
    for (const hintsUsed of [-3, 1.5, 'x', Number.NaN]) expect(restorePlay(P, entry({ hintsUsed })).hintsUsed, String(hintsUsed)).toBe(0);
    for (const elapsed of [-5, Number.NaN, Number.POSITIVE_INFINITY, 'x']) expect(restorePlay(P, entry({ elapsed })).elapsedMs, String(elapsed)).toBe(0);
  });

  it('marks that are not a board of this size, or hold something that is no mark, start fresh', () => {
    for (const bad of [[0, 1, 2], [...marks, 0], marks.map((m, i) => (i === 5 ? 7 : m)), marks.map((m, i) => (i === 5 ? null : m)), 'x']) {
      expect(restorePlay(P, entry({ marks: bad })).marks).toEqual(blank());
    }
  });

  it('a board saved complete but never counted as won gets its last dragon back to place, and then wins once', () => {
    const full = blank();
    P.solution.forEach((_, row) => (full[real(row)] = 2));
    const d = disk(false, entry({ marks: full, hearts: 3, hintsUsed: 0 }));
    const store = open(d);
    expect(store.play.value?.done).toBe(false);
    expect(store.play.value?.marks.filter((m) => m === 2)).toHaveLength(P.n - 1);
    store.longPress(real(P.n - 1));
    expect(store.play.value?.done).toBe(true);
    expect(d.save.levels[LEVEL]).toMatchObject({ done: true, stars: 3 });
    expect(d.save.stats.games).toBe(1);
  });
});

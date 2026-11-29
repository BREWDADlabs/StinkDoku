import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore, type GameStore } from './store';

// Golden level 1 (4x4): solution[row] is the dragon's column in that row.
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const RIGHT = (row: number): number => row * 4 + (PUZZLE.solution[row] ?? 0);
const WRONG = (row: number): number => row * 4 + (((PUZZLE.solution[row] ?? 0) + 1) % 4);

/** A save that has reached level 20, so the levels these tests play are real levels (a jump above the unlocked one is a test play and is never saved). */
function reached(): SaveV2 {
  return { ...defaultSave(), unlocked: 20 };
}

function fakePersistence(save: SaveV2 = reached()) {
  return {
    loadSave: () => structuredClone(save),
    writeSave: vi.fn(() => true),
    loadSettings: defaultSettings,
    writeSettings: vi.fn(() => true),
    loadExtras: defaultExtras,
    writeExtras: vi.fn(() => true),
  };
}

type Fake = ReturnType<typeof fakePersistence>;
const lastWrite = (p: Fake): SaveV2 => (p.writeSave.mock.calls.at(-1) as unknown as [SaveV2])[0];

let clock = 1_000_000;
const now = (): number => clock;
const advance = (ms: number): void => {
  for (let t = 0; t < ms; t += 250) {
    const step = Math.min(250, ms - t);
    clock += step;
    vi.advanceTimersByTime(step);
  }
};

function open(save?: SaveV2, mode: 'campaign' | 'daily' | 'race' | 'h2h' = 'campaign'): { store: GameStore; p: Fake } {
  const p = fakePersistence(save);
  const store = createGameStore({ persistence: p, now });
  store.startPlay({ mode, puzzle: PUZZLE, level: mode === 'campaign' ? 14 : undefined, date: mode === 'daily' ? '2026-11-17' : undefined });
  return { store, p };
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('starting a game', () => {
  it('starts a campaign level on the play screen with full puffs and the clock running', () => {
    const { store } = open();
    expect(store.screen.value).toBe('play');
    expect(store.mode.value).toBe('campaign');
    expect(store.level.value).toBe(14);
    expect(store.play.value?.puffs).toBe(3);
    advance(1000);
    expect(store.elapsedMs.value).toBe(1000);
  });

  it('resumes an unfinished save exactly where it was', () => {
    const save = defaultSave();
    save.levels['14'] = { puzzle: PUZZLE, marks: [0, 1, 2, 0, ...Array(12).fill(0)], hearts: 2, hintsUsed: 1, elapsed: 33, done: false }; // a scratch, and the real dragon of row 1
    const { store } = open(save);
    expect(store.play.value?.marks[1]).toBe(1);
    expect(store.play.value?.marks[2]).toBe(2);
    expect(store.play.value?.puffs).toBe(2);
    expect(store.play.value?.hintsUsed).toBe(1);
    expect(store.elapsedMs.value).toBe(33_000);
  });

  it('a finished level replays fresh and never overwrites its saved result', () => {
    const save = defaultSave();
    save.levels['14'] = { done: true, stars: 3, seconds: 40 };
    const { store, p } = open(save);
    expect(store.play.value?.marks.every((m) => m === 0)).toBe(true);
    store.tap(RIGHT(0));
    advance(400);
    store.flush();
    expect(p.writeSave).not.toHaveBeenCalled();
  });

  it('a level lost and closed earlier comes back as a fresh try', () => {
    const save = defaultSave();
    save.levels['14'] = { puzzle: PUZZLE, marks: Array(16).fill(0), hearts: 0, hintsUsed: 2, elapsed: 90, done: false };
    const { store } = open(save);
    expect(store.play.value?.puffs).toBe(3);
    expect(store.play.value?.hintsUsed).toBe(0);
  });
});

describe('playing', () => {
  it('taps go through the reducers: a claw, a dragon, a wrong dragon', () => {
    const { store } = open();
    store.tap(5);
    expect(store.play.value?.marks[5]).toBe(1);
    store.longPress(RIGHT(0));
    expect(store.play.value?.marks[RIGHT(0)]).toBe(2);
    store.longPress(WRONG(1));
    expect(store.play.value?.puffs).toBe(2);
  });

  it('a swipe is one undo step; undo and redo work', () => {
    const { store } = open();
    store.paintCells([0, 1, 2], 'x');
    expect(store.play.value?.undo).toHaveLength(1);
    store.undo();
    expect(store.play.value?.marks[1]).toBe(0);
    store.redo();
    expect(store.play.value?.marks[1]).toBe(1);
  });

  it('three hints at most', () => {
    const { store } = open();
    expect([store.useHint(), store.useHint(), store.useHint(), store.useHint()]).toEqual([true, true, true, false]);
    expect(store.play.value?.hintsUsed).toBe(3);
  });

  it('winning stops the clock and is saved as a finished level, not as in progress', () => {
    const { store, p } = open();
    for (let row = 0; row < 4; row++) store.longPress(RIGHT(row));
    expect(store.play.value?.done).toBe(true);
    const at = store.elapsedMs.value;
    advance(2000);
    expect(store.elapsedMs.value).toBe(at);
    expect(lastWrite(p).levels['14']).toMatchObject({ done: true });
    expect(lastWrite(p).levels['14']).not.toHaveProperty('marks');
  });

  it('losing stops the clock and saves the lost state', () => {
    const { store, p } = open();
    for (let row = 0; row < 3; row++) store.longPress(WRONG(row));
    expect(store.play.value?.lost).toBe(true);
    expect(lastWrite(p).levels['14']?.hearts).toBe(0);
  });
});

describe('saving', () => {
  it('waits 300 ms after the last change, then writes once', () => {
    const { store, p } = open();
    store.tap(5);
    advance(200);
    store.tap(6);
    advance(200);
    expect(p.writeSave).not.toHaveBeenCalled();
    advance(150);
    expect(p.writeSave).toHaveBeenCalledTimes(1);
    const entry = lastWrite(p).levels['14'];
    expect(entry?.marks?.[5]).toBe(1);
    expect(entry?.marks?.[6]).toBe(1);
    expect(entry).toMatchObject({ hearts: 3, hintsUsed: 0, done: false });
    expect(entry?.puzzle).toEqual(PUZZLE);
  });

  it('writes the elapsed time in whole seconds', () => {
    const { store, p } = open();
    advance(5600);
    store.tap(5);
    advance(300);
    expect(lastWrite(p).levels['14']?.elapsed).toBe(5);
  });

  it('a daily is saved under its date', () => {
    const { store, p } = open(undefined, 'daily');
    store.tap(5);
    advance(300);
    expect(lastWrite(p).daily['2026-11-17']?.marks?.[5]).toBe(1);
  });

  it('settings and extras write at once; settings get a new timestamp', () => {
    const { store, p } = open();
    store.updateSettings({ sound: false });
    expect(p.writeSettings).toHaveBeenCalledTimes(1);
    expect(store.settings.value.sound).toBe(false);
    expect(store.settings.value.settingsUpdatedAt).toBe(clock);
    store.updateExtras((e) => ({ ...e, lessons: ['single'] }));
    expect(p.writeExtras).toHaveBeenCalledTimes(1);
    expect(store.extras.value.lessons).toEqual(['single']);
  });
});

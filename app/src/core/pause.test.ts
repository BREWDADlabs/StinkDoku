import { describe, it, expect } from 'vitest';
import { isPausedView, autoPausable, NO_PAUSE_MODES, restoreState, shouldPersist, type Mode, type PauseView } from './pause';
import * as old from '../../../test/legacy/js/pause.js';

const base: PauseView = { hasGame: true, paused: true, completed: false, hearts: 3, mode: 'campaign' };

describe('isPausedView', () => {
  it('covers the board for a paused campaign or daily game', () => {
    expect(isPausedView(base)).toBe(true);
    expect(isPausedView({ ...base, mode: 'daily' })).toBe(true);
  });
  it('does not cover a running game, a finished game, or a lost game', () => {
    expect(isPausedView({ ...base, paused: false })).toBe(false);
    expect(isPausedView({ ...base, completed: true })).toBe(false);
    expect(isPausedView({ ...base, hearts: 0 })).toBe(false);
    expect(isPausedView({ ...base, hasGame: false })).toBe(false);
  });
  it('never covers race (server time) or head-to-head', () => {
    expect(NO_PAUSE_MODES).toEqual(['race', 'h2h']);
    expect(isPausedView({ ...base, mode: 'race' })).toBe(false);
    expect(isPausedView({ ...base, mode: 'h2h' })).toBe(false);
  });
});

describe('autoPausable (background / hidden tab)', () => {
  it('pauses campaign and daily, never race or head-to-head', () => {
    expect(autoPausable('campaign')).toBe(true);
    expect(autoPausable('daily')).toBe(true);
    expect(autoPausable('race')).toBe(false);
    expect(autoPausable('h2h')).toBe(false);
  });
});

describe('Resume works: a finished level replays instead of reopening locked', () => {
  const puzzle = { n: 5 };
  it('a done level starts fresh: empty board, full puff, clock 0, NOT completed', () => {
    const st = restoreState({ done: true, stars: 3, seconds: 40 }, 5);
    expect(st).toEqual({ marks: Array(25).fill(0), hearts: 3, hintsUsed: 0, elapsed: 0, completed: false, replay: true });
  });
  it('a done save with stale marks still replays from scratch', () => {
    expect(restoreState({ done: true, marks: Array(25).fill(2), puzzle, hearts: 1 }, 5).marks.every(m => m === 0)).toBe(true);
  });
  it('an unfinished save resumes exactly where it was', () => {
    const marks = Array(25).fill(0); marks[3] = 2; marks[7] = 1;
    expect(restoreState({ marks, puzzle, hearts: 2, hintsUsed: 1, elapsed: 33, done: false }, 5))
      .toEqual({ marks, hearts: 2, hintsUsed: 1, elapsed: 33, completed: false, replay: false });
  });
  it('no save, or a save for a different board size, starts blank', () => {
    expect(restoreState(null, 6).marks).toHaveLength(36);
    expect(restoreState({ marks: [1, 2], puzzle: { n: 4 } }, 6).marks).toEqual(Array(36).fill(0));
  });
  it('is never `completed` at start, so togglePause/place are not locked out', () => {
    for (const saved of [null, { done: true }, { done: false, marks: [], puzzle }]) expect(restoreState(saved, 5).completed).toBe(false);
  });
  it('a replay never overwrites the saved result', () => {
    expect(shouldPersist({ done: true, stars: 3 })).toBe(false);
    expect(shouldPersist({ done: false })).toBe(true);
    expect(shouldPersist(undefined)).toBe(true);
  });
});

describe('equals the legacy pause.js (test/legacy/js)', () => {
  it('isPausedView, autoPausable, restoreState and shouldPersist agree on many inputs', () => {
    const modes: (Mode | undefined)[] = ['campaign', 'daily', 'race', 'h2h', undefined];
    for (const mode of modes) {
      for (const paused of [true, false]) {
        for (const hearts of [0, 1, 3]) {
          const v: PauseView = { hasGame: true, paused, completed: false, hearts, mode };
          expect(isPausedView(v)).toBe(old.isPausedView(v));
        }
      }
      expect(autoPausable(mode)).toBe(old.autoPausable(mode));
    }
    const puzzle = { n: 5 };
    for (const saved of [null, { done: true, stars: 3 }, { marks: [1, 2], puzzle, hearts: 2 }, { marks: Array(25).fill(0), puzzle, hearts: 1, hintsUsed: 2, elapsed: 9 }]) {
      expect(restoreState(saved, 5)).toEqual(old.restoreState(saved, 5));
      expect(shouldPersist(saved)).toBe(old.shouldPersist(saved));
    }
  });
});

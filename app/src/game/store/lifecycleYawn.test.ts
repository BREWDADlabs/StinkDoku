import { effect } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore, type GameStore } from './store';

// After 45 seconds of the game's clock with no play, the dragons yawn once (a yawn event); any play starts the count again.
// No yawn in a race or a match, with a hint open, on a finished board, or while paused (the clock is stopped then).
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const persistence = () => ({ loadSave: (): SaveV2 => ({ ...defaultSave(), unlocked: 10 }), writeSave: vi.fn(() => true), loadSettings: defaultSettings, writeSettings: vi.fn(() => true), loadExtras: defaultExtras, writeExtras: vi.fn(() => true) });
let clock = 0;
const advance = (ms: number): void => {
  for (let t = 0; t < ms; t += 250) {
    const step = Math.min(250, ms - t);
    clock += step;
    vi.advanceTimersByTime(step);
  }
};
function open(mode: 'campaign' | 'daily' | 'race' | 'h2h', level = 21) {
  const store: GameStore = createGameStore({ persistence: persistence(), now: () => clock });
  store.startPlay({ mode, puzzle: PUZZLE, level: mode === 'campaign' ? level : undefined, date: mode === 'daily' ? '2026-11-17' : undefined });
  const yawns: number[] = [];
  let seen = store.events.peek().seq;
  effect(() => {
    const batch = store.events.value;
    if (batch.seq === seen) return;
    seen = batch.seq;
    if (batch.items.some((e) => e.type === 'yawn')) yawns.push(clock);
  });
  return { store, yawns };
}
beforeEach(() => {
  vi.useFakeTimers();
  clock = 5_000_000;
});
afterEach(() => vi.useRealTimers());

describe('the dragons yawn when you have been thinking a while', () => {
  it('once, at 45 seconds without play, and again only after more play and another 45 seconds', () => {
    const { store, yawns } = open('campaign');
    advance(44_000);
    expect(yawns).toEqual([]);
    advance(2000);
    expect(yawns).toHaveLength(1);
    advance(30_000);
    expect(yawns, 'once per idle stretch').toHaveLength(1);
    store.tap(5);
    advance(46_000);
    expect(yawns).toHaveLength(2);
  });
  it('not on a coached tutorial board (the coach card is under the board)', () => {
    for (const level of [1, 3, 4, 10]) {
      const coached = open('campaign', level);
      advance(50_000);
      expect(coached.yawns, `level ${level}`).toEqual([]);
    }
  });
  it('never once the dragons are asleep (a long gap between ticks, such as a backgrounded app, goes straight to sleep)', () => {
    const { yawns } = open('campaign');
    clock += 130_000;
    vi.advanceTimersByTime(1000);
    expect(yawns).toEqual([]);
  });
  it('a practice or daily board yawns too; a race and a match never do', () => {
    const daily = open('daily');
    advance(50_000);
    expect(daily.yawns).toHaveLength(1);
    for (const mode of ['race', 'h2h'] as const) {
      const r = open(mode);
      advance(50_000);
      expect(r.yawns, mode).toEqual([]);
    }
  });
  it('not with a hint open (the player is reading it), and not while paused', () => {
    const hinted = open('campaign');
    expect(hinted.store.showHint(), 'a hint is open').not.toBeNull();
    advance(50_000);
    expect(hinted.yawns).toEqual([]);
    const paused = open('campaign');
    paused.store.pause();
    advance(50_000);
    expect(paused.yawns).toEqual([]);
  });
});

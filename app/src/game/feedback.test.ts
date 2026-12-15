import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { PUFF_FX_MS, PULSE_MS, POP_MS, createFeedback, wrongText, type Feedback } from './feedback';
import { createGameStore } from './store/store';
import type { GameStore } from './store/types';
import { dragonSlot } from '../brand/dragons';
import { VOICES } from '../brand/voices';

// Golden level 1 (4x4): solution [2, 0, 3, 1].
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const RIGHT = (row: number): number => row * 4 + (PUZZLE.solution[row] ?? 0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(opts: { reduced?: boolean; level?: number } = {}) {
  const store: GameStore = createGameStore({
    persistence: {
      loadSave: defaultSave,
      writeSave: () => true,
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: defaultExtras,
      writeExtras: () => true,
    },
  });
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: opts.level ?? 14 });
  const audio = { play: vi.fn(() => true), setEnabled: vi.fn(), setVolume: vi.fn() };
  const haptic = vi.fn(() => Promise.resolve());
  const fb: Feedback = createFeedback({ store, audio: audio as never, haptic, reducedMotion: () => Boolean(opts.reduced) });
  return { store, audio, haptic, fb };
}

describe('a dragon lands', () => {
  it('plays the place sound and a light haptic, hops, and pulses the row, column and area with lineDone', () => {
    const s = setup();
    s.store.longPress(RIGHT(0));
    expect(s.audio.play).toHaveBeenCalledWith('place');
    expect(s.audio.play).toHaveBeenCalledWith('lineDone');
    expect(s.haptic).toHaveBeenCalledWith('light');
    expect(s.fb.pop.value).toBe(RIGHT(0));
    expect(s.fb.pulse.value).toContain(RIGHT(0));
    expect(s.fb.pulse.value.length).toBeGreaterThan(4);
    vi.advanceTimersByTime(PULSE_MS);
    expect(s.fb.pulse.value).toEqual([]);
    expect(s.fb.pop.value).toBe(RIGHT(0));
    vi.advanceTimersByTime(POP_MS);
    expect(s.fb.pop.value).toBeNull();
  });
});

describe('a wrong dragon', () => {
  it('puffs, buzzes, says why when it can be seen, and shows the puff effect for about a second', () => {
    const s = setup();
    s.store.longPress(RIGHT(0)); // cell 2
    s.store.longPress(5); // touches the dragon on cell 2
    expect(s.audio.play).toHaveBeenCalledWith('puff');
    expect(s.haptic).toHaveBeenCalledWith('error');
    expect(s.fb.voice.value?.text).toMatch(/ Too close to a dragon!$/);
    expect(s.fb.fx.value).toHaveLength(1);
    expect(s.fb.fx.value[0]).toMatchObject({ index: 5, slot: PUZZLE.regions[5] });
    vi.advanceTimersByTime(PUFF_FX_MS);
    expect(s.fb.fx.value).toEqual([]);
  });

  it('with nothing to point at the dragon says its own line and nudges toward a hint; on a tutorial level it points at the tip', () => {
    const s = setup();
    s.store.longPress(5);
    expect(s.fb.voice.value?.text).toBe(`${VOICES[dragonSlot(PUZZLE.regions[5] ?? 0)]?.mistake} Not here. A hint can show where to look.`);
    const tutorial = setup({ level: 1 });
    tutorial.store.longPress(5);
    expect(tutorial.fb.voice.value?.text).toMatch(/ No puff lost while you learn\. Try the outlined square!$/);
  });

  it('wording by reason', () => {
    expect(wrongText('row', false)).toBe('This row already has its dragon.');
    expect(wrongText('col', false)).toBe('This column already has its dragon.');
    expect(wrongText('color', false)).toBe('This color already has its dragon.');
  });

  it('a mistake with nothing on the board to point at nudges toward a hint while one is left', () => {
    expect(wrongText(null, false, 2)).toBe('Not here. A hint can show where to look.');
    expect(wrongText(null, false, 0), 'no hint left, nothing to point at').toBe('');
    expect(wrongText(null, false), 'unknown hints, nothing to point at').toBe('');
    expect(wrongText(null, true, 2), 'the tutorial keeps its own line').toBe('No puff lost while you learn. Try the outlined square!');
    expect(wrongText('row', false, 2), 'a visible reason is never replaced').toBe('This row already has its dragon.');
  });

  it('the first dragon on an empty board says the nudge', () => {
    const s = setup();
    s.store.longPress(0); // wrong, with no dragon placed to point at
    expect(s.fb.voice.value?.text).toMatch(/ Not here\. A hint can show where to look\.$/);
  });
});

describe('claws, undo and hints', () => {
  it('a claw and an erase play their sounds with a selection tick', () => {
    const s = setup();
    s.store.tap(5);
    expect(s.audio.play).toHaveBeenLastCalledWith('claw');
    vi.advanceTimersByTime(1000);
    s.store.tap(5);
    expect(s.audio.play).toHaveBeenLastCalledWith('erase');
    expect(s.haptic).toHaveBeenCalledWith('selection');
  });

  it('a swipe plays the claw sound but gives no extra tick when the finger lifts (the squares ticked as it moved)', () => {
    const s = setup();
    s.store.paintCells([5, 6, 7], 'x');
    expect(s.audio.play).toHaveBeenLastCalledWith('claw');
    expect(s.haptic).not.toHaveBeenCalled();
  });

  it('undo and redo tick; a hint plays the hint sound', () => {
    const s = setup();
    s.store.tap(5);
    s.store.undo();
    expect(s.audio.play).toHaveBeenLastCalledWith('tap');
    s.store.useHint();
    expect(s.audio.play).toHaveBeenLastCalledWith('hint');
  });
});

describe('reduced motion and settings', () => {
  it('reduced motion switches off the hop, pulse and puff but keeps sounds, haptics and the bubble', () => {
    const s = setup({ reduced: true });
    s.store.longPress(RIGHT(0));
    s.store.longPress(5);
    expect(s.fb.pop.value).toBeNull();
    expect(s.fb.pulse.value).toEqual([]);
    expect(s.fb.fx.value).toEqual([]);
    expect(s.audio.play).toHaveBeenCalledWith('place');
    expect(s.audio.play).toHaveBeenCalledWith('puff');
    expect(s.fb.voice.value?.text).toBeTruthy();
  });

  it('follows the sound setting and the volume', () => {
    const s = setup();
    expect(s.audio.setEnabled).toHaveBeenLastCalledWith(true);
    s.store.updateSettings({ sound: false });
    expect(s.audio.setEnabled).toHaveBeenLastCalledWith(false);
    s.store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, volume: 0.4 } }));
    expect(s.audio.setVolume).toHaveBeenLastCalledWith(0.4);
  });

  it('dispose stops reacting and clears timers', () => {
    const s = setup();
    s.fb.dispose();
    s.audio.play.mockClear();
    s.store.tap(5);
    expect(s.audio.play).not.toHaveBeenCalled();
  });
});

// The glowing square of a Dragon School lesson: it is always a right move, whatever the learner has tapped, and
// doing what it says finishes every lesson board.
import { describe, expect, it } from 'vitest';
import { LESSONS, type Lesson } from '../../core/lessons';
import { rng } from '../../core/rng';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore, type GameStore } from '../store/store';
import { lessonPointer } from './Lesson';

function open(lesson: Lesson): GameStore {
  const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  store.startPlay({ mode: 'campaign', puzzle: { n: lesson.n, regions: lesson.regions, solution: lesson.solution } });
  return store;
}
const isReal = (lesson: Lesson, cell: number): boolean => lesson.solution[Math.floor(cell / lesson.n)] === cell % lesson.n;

/** Does what the pointer says: a dragon, a scratch, or a scratch taken off. */
function obey(store: GameStore, pointer: { cell: number; place: boolean }, at: number): void {
  if (pointer.place) store.longPress(pointer.cell);
  else store.tap(pointer.cell, at);
}

describe('the lesson pointer', () => {
  it('following it finishes every lesson with no wrong dragon', () => {
    for (const lesson of LESSONS) {
      const store = open(lesson);
      for (let turn = 0; turn < 100 && !store.play.value?.done; turn++) {
        const pointer = lessonPointer(store, lesson);
        if (!pointer) throw new Error(`${lesson.id}: no pointer on an unfinished board`);
        obey(store, pointer, turn * 2000);
      }
      expect(store.play.value?.done, lesson.id).toBe(true);
      expect(store.play.value?.wrongs ?? 0, lesson.id).toBe(0);
      store.dispose();
    }
  });

  it('a scratch on a real dragon square is cleared first, and the pointer never asks for a wrong move after it', () => {
    for (const lesson of LESSONS) {
      const store = open(lesson);
      const real = lesson.solution[0] as number;
      store.tap(real, 0);
      expect(lessonPointer(store, lesson), lesson.id).toEqual({ cell: real, place: false, clear: true });
      store.dispose();
    }
  });

  it('whatever the learner taps (stray scratches, scratches on real squares, wrong dragons), the pointer stays right and finishes the board', () => {
    const random = rng(41);
    for (let game = 0; game < 400; game++) {
      const lesson = LESSONS[game % LESSONS.length] as Lesson;
      const store = open(lesson);
      for (let turn = 0; turn < 300 && !store.play.value?.done; turn++) {
        const pointer = lessonPointer(store, lesson);
        if (!pointer) throw new Error(`${lesson.id} game ${game}: no pointer on an unfinished board`);
        const mark = store.play.value?.marks[pointer.cell];
        if (pointer.place) expect(isReal(lesson, pointer.cell) && mark === 0, `${lesson.id}: a dragon is asked for on an open real square`).toBe(true);
        else if (pointer.clear) expect(isReal(lesson, pointer.cell) && mark === 1, `${lesson.id}: a scratch is cleared only off a real square`).toBe(true);
        else expect(!isReal(lesson, pointer.cell) && mark === 0, `${lesson.id}: a scratch is asked for on an open square that is not a dragon square`).toBe(true);
        const stray = Math.floor(random() * lesson.n * lesson.n);
        const roll = random();
        if (roll < 0.25) store.tap(stray, turn * 2000);
        else if (roll < 0.35) store.longPress(stray);
        else obey(store, pointer, turn * 2000);
      }
      expect(store.play.value?.done, `${lesson.id} game ${game}`).toBe(true);
      store.dispose();
    }
  });
});

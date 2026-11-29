import { describe, expect, it } from 'vitest';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { grantVeteranLessons } from './lessonsGrant';
import { createGameStore } from './store/store';

function make(doneLevels: number, lessons: string[] = []) {
  const save = defaultSave();
  for (let i = 1; i <= doneLevels; i++) save.levels[String(i)] = { done: true, stars: 2, seconds: 30 } as never;
  return createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => ({ ...defaultExtras(), lessons }), writeExtras: () => true },
  });
}

describe('lessons for players who already played', () => {
  it('a veteran with none recorded gets all four marked done', () => {
    const store = make(10);
    expect(grantVeteranLessons(store)).toBe(true);
    expect(store.extras.value.lessons).toEqual(['single', 'line', 'reach', 'set']);
  });
  it('a new player keeps the lessons to learn', () => {
    const store = make(3);
    expect(grantVeteranLessons(store)).toBe(false);
    expect(store.extras.value.lessons).toEqual([]);
  });
  it('lessons already recorded are left alone', () => {
    const store = make(20, ['single']);
    expect(grantVeteranLessons(store)).toBe(false);
    expect(store.extras.value.lessons).toEqual(['single']);
  });
});

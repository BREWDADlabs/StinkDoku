import { describe, expect, it, vi } from 'vitest';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { checkBadges } from './badgeWatch';
import { createGameStore } from './store/store';

function make() {
  const save = defaultSave();
  save.levels = { '1': { done: true, stars: 3, seconds: 30 } as never };
  return createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
}

describe('badge watcher', () => {
  it('records a badge the save already proves, once, with a cheer', () => {
    const store = make();
    const cheer = vi.fn();
    expect(checkBadges(store, cheer)).toEqual(['first-level']);
    expect(store.extras.value.badges['first-level']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(cheer).toHaveBeenCalledWith('Badge earned: First dragon home', 'first-level');
    expect(checkBadges(store, cheer)).toEqual([]);
    expect(cheer).toHaveBeenCalledOnce();
  });
});

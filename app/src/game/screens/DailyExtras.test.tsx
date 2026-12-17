import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { setAccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { fakeServices } from '../settings/fakeServices';
import { createGameStore } from '../store/store';
import { DailyScreen } from './Daily';

// Extra lines under the Daily screen for tall screens: the streak, yesterday's result and what counts. Additive: nothing
// above them moves, and they only say what the real streak rules say (a finished Daily Race counts; practice does not).
let host: HTMLElement;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setAccountServices(fakeServices());
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
});

const today = todayUTC();
const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
async function mount(save: SaveV2): Promise<void> {
  const store = createGameStore({ persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><DailyScreen now={() => Date.parse(`${today}T20:00:00Z`)} /></GameCtx.Provider>, host));
}
const extras = (): string => host.querySelector('.daily-extras')?.textContent ?? '';
const streakLine = (): string => host.querySelector('.daily-streak')?.textContent ?? '';

describe('the Daily screen extras', () => {
  it('the live streak is one line above the calendar, on every screen, and says when there is none yet', async () => {
    const save = defaultSave();
    save.streak = 4;
    save.lastDaily = today;
    await mount(save);
    expect(streakLine()).toContain('4-day streak');
    expect(host.querySelectorAll('.daily-streak')).toHaveLength(1);
    const all = [...host.querySelectorAll('.daily-streak, .cal-head')].map((e) => e.className);
    expect(all).toEqual(['daily-streak', 'cal-head']);
    render(null, host);
    host.remove();
    await mount(defaultSave());
    expect(streakLine()).toContain('Start a streak today');
  });
  it('a streak that last counted before yesterday is over, so it is not shown as live', async () => {
    const save = defaultSave();
    save.streak = 6;
    save.lastDaily = '2020-01-01';
    await mount(save);
    expect(streakLine()).not.toContain('6-day streak');
  });
  it('give yesterday\'s finished race time, or say it was not played', async () => {
    const save = defaultSave();
    save.daily = { [yesterday]: { done: true, stars: 2, seconds: 252 } };
    await mount(save);
    expect(extras()).toContain('Yesterday: finished in 4:12');
    render(null, host);
    host.remove();
    await mount(defaultSave());
    expect(extras()).toContain('Yesterday: not played');
  });
  it('say only what counts: a finished Daily Race keeps the streak, practice does not', async () => {
    await mount(defaultSave());
    expect(extras()).toContain('Only a finished Daily Race keeps your streak. Practice puzzles do not.');
  });
  it('come after the race card and the practice button, so nothing above them moves', async () => {
    await mount(defaultSave());
    const order = [...host.querySelector('main')!.children].map((c) => c.className || c.tagName);
    expect(order.indexOf('daily-extras')).toBe(order.length - 1);
    expect(order.indexOf('cal')).toBeLessThan(order.indexOf('daily-extras'));
  });
});

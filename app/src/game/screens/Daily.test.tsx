import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { dailyPuzzle } from '../../core/daily';
import { practicePuzzle } from '../../core/practice';
import { todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { createGameStore } from '../store/store';
import { setAccountServices } from '../accountServices';
import { fakeServices } from '../settings/fakeServices';
import { DailyScreen } from './Daily';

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

async function mount(save: SaveV2 = defaultSave(), now = () => Date.parse(todayUTC() + 'T20:00:00Z')) {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav }}><DailyScreen now={now} /></GameCtx.Provider>, host));
  return { store, nav };
}
const click = (label: string) => act(() => ([...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent === label) as HTMLButtonElement).click());

describe('Daily screen', () => {
  it('shows the countdown and this month with today marked (the streak is on the race card, not at the top)', async () => {
    const save = defaultSave();
    save.streak = 3;
    save.lastDaily = todayUTC();
    await mount(save);
    expect(host.textContent).not.toContain('Current streak');
    expect(host.textContent).toContain('Next puzzle in 4h 0m');
    expect(host.querySelectorAll('.cal i.today')).toHaveLength(1);
  });
  it('puts a dragon on finished days and labels them for screen readers', async () => {
    const save = defaultSave();
    save.daily[todayUTC()] = { done: true, stars: 3, seconds: 40 } as never;
    await mount(save);
    const played = host.querySelector('.cal i.played');
    expect(played?.querySelector('img')).not.toBeNull();
    expect(played?.getAttribute('aria-label')).toMatch(/, played$/);
  });
  it('steps back through months, never past a year, and forward again', async () => {
    await mount();
    const prev = host.querySelector('[aria-label="Previous month"]') as HTMLButtonElement;
    const nextBtn = host.querySelector('[aria-label="Next month"]') as HTMLButtonElement;
    expect(nextBtn.disabled).toBe(true);
    const title = host.querySelector('.cal-head strong')?.textContent;
    await click('Previous month');
    expect(host.querySelector('.cal-head strong')?.textContent).not.toBe(title);
    expect(nextBtn.disabled).toBe(false);
    for (let i = 0; i < 12; i++) if (!prev.disabled) await click('Previous month');
    expect(prev.disabled).toBe(true);
  });
});

describe('Practice on the Daily screen', () => {
  it('Practice opens the one practice board on the play screen', async () => {
    const { store, nav } = await mount();
    await click('Practice puzzle');
    expect(store.mode.value).toBe('daily');
    expect(store.date.value).toBe(todayUTC());
    expect(store.play.value?.puzzle).toEqual(practicePuzzle());
    expect(nav.current.value).toBe('play');
  });
  it('Practice opens the same board on two different days', async () => {
    const boards = [];
    for (const day of ['2026-11-27', '2026-12-05']) {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(day + 'T09:00:00Z'));
      const { store } = await mount(defaultSave(), () => Date.now());
      await click('Practice puzzle');
      expect(store.date.value).toBe(day);
      boards.push(store.play.value?.puzzle);
      render(null, host);
      host.remove();
      vi.useRealTimers();
    }
    expect(boards[0]).toEqual(practicePuzzle());
    expect(boards[1]).toEqual(boards[0]);
  });
  it('the note under Practice says it is for learning and does not count toward the streak', async () => {
    await mount();
    expect(host.textContent).toContain('For learning. It does not count toward your streak.');
    expect(host.textContent?.toLowerCase()).not.toContain('sudoku');
  });
  it('an unfinished practice from an older app (another board) is not laid onto the practice board', async () => {
    const save = defaultSave();
    const old = dailyPuzzle(todayUTC());
    const marks = Array(old.n * old.n).fill(0);
    marks[old.solution[0] as number] = 2;
    marks[1] = 1;
    save.daily[todayUTC()] = { puzzle: old, marks, hearts: 2, hintsUsed: 1, elapsed: 30, done: false };
    const { store } = await mount(save);
    await click('Practice puzzle');
    expect(store.play.value?.puzzle).toEqual(practicePuzzle());
    expect(store.play.value?.marks.every((m) => m === 0)).toBe(true);
    expect(store.play.value?.hintsUsed).toBe(0);
  });
});

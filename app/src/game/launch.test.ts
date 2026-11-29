import { describe, expect, it } from 'vitest';
import { defaultSave, type SaveV2 } from '../platform/saveTypes';
import { dailyPuzzle } from '../core/daily';
import { practicePuzzle } from '../core/practice';
import { decideLaunch } from './launch';

const puzzle = { n: 4, regions: Array(16).fill(0), solution: [2, 0, 3, 1] };
const none = (): null => null;
/** What storage holds for this save, as the real app passes to decideLaunch. */
const stored = (save: SaveV2) => (key: string): string | null => (key === 'stinky-dragons-v2' ? JSON.stringify(save) : null);
const TODAY = '2026-11-17';

function withLevel(n: number, entry: Record<string, unknown>): SaveV2 {
  const save = defaultSave();
  save.levels[n] = entry;
  return save;
}

describe('what the app opens into', () => {
  it('a brand-new install starts the first-run flow', () => {
    expect(decideLaunch(defaultSave(), none, TODAY)).toEqual({ kind: 'firstRun' });
  });

  it('anyone with earlier play lands on Home', () => {
    const save = defaultSave();
    save.unlocked = 5;
    expect(decideLaunch(save, stored(save), TODAY)).toEqual({ kind: 'home' });
    expect(decideLaunch(defaultSave(), (k) => (k === 'stinky-seen-how' ? '1' : null), TODAY)).toEqual({ kind: 'home' });
  });

  it('an unfinished campaign level resumes', () => {
    const save = withLevel(12, { puzzle, marks: [0, 1, ...Array(14).fill(0)], hearts: 2, done: false });
    expect(decideLaunch(save, none, TODAY)).toEqual({ kind: 'resume', mode: 'campaign', level: 12 });
  });

  it('the highest unfinished level wins when there are several', () => {
    const save = withLevel(12, { puzzle, marks: [0, 1, ...Array(14).fill(0)], done: false });
    save.levels[30] = { puzzle, marks: [2, ...Array(15).fill(0)], done: false };
    expect(decideLaunch(save, none, TODAY)).toMatchObject({ level: 30 });
  });

  it("today's unfinished practice resumes when no campaign level is open; an old day's does not", () => {
    const practice = practicePuzzle();
    const marks = [1, ...Array(35).fill(0)];
    const save = defaultSave();
    save.daily[TODAY] = { puzzle: practice, marks, done: false };
    expect(decideLaunch(save, none, TODAY)).toEqual({ kind: 'resume', mode: 'daily', date: TODAY });
    const old = defaultSave();
    old.daily['2026-11-10'] = { puzzle: practice, marks, done: false };
    expect(decideLaunch(old, none, TODAY).kind).not.toBe('resume');
  });

  it('an unfinished daily board from an older app (not the practice board) is not offered to resume', () => {
    const daily = dailyPuzzle(TODAY);
    const save = defaultSave();
    save.daily[TODAY] = { puzzle: daily, marks: [1, ...Array(daily.n * daily.n - 1).fill(0)], done: false };
    expect(decideLaunch(save, stored(save), TODAY)).toEqual({ kind: 'home' });
  });

  it('a finished level, an untouched board and a lost game with no marks do not resume', () => {
    const finished = withLevel(3, { done: true, stars: 3, seconds: 20 });
    expect(decideLaunch(finished, stored(finished), TODAY).kind).toBe('home');
    const untouched = withLevel(3, { puzzle, marks: Array(16).fill(0), hearts: 3, elapsed: 0, done: false });
    expect(decideLaunch(untouched, stored(untouched), TODAY).kind).not.toBe('resume');
  });
});

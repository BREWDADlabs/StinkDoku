import { describe, expect, it } from 'vitest';
import { createPlay, secondWind } from '../../core/board';
import type { Puzzle } from '../../core/puzzle';
import { defaultSave } from '../../platform/saveTypes';
import { restorePlay, withProgress } from './progress';

const A: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const B: Puzzle = { ...A, regions: [0, 0, 1, 2, 0, 1, 1, 2, 0, 3, 1, 2, 3, 3, 2, 2] };

describe('putting a saved game back', () => {
  it('a second wind already taken stays taken after the app is closed', () => {
    const lost = { ...createPlay(A, 3), lost: true, puffs: 0 };
    const play = secondWind(lost);
    const save = withProgress(defaultSave(), 'campaign', '30', { ...play, marks: play.marks.map((m, i) => (i === 0 ? 1 : m)) as typeof play.marks }, 5000);
    const back = restorePlay(A, save?.levels['30']);
    expect(back.secondWindUsed).toBe(true);
    expect(back.puffs).toBe(1);
  });

  it('a game saved on a different board starts fresh instead of putting marks on the wrong squares', () => {
    const play = { ...createPlay(A, 2), marks: A.regions.map((_, i) => (i === 5 ? 1 : 0)) as ReturnType<typeof createPlay>['marks'] };
    const save = withProgress(defaultSave(), 'campaign', '30', play, 9000);
    const back = restorePlay(B, save?.levels['30']);
    expect(back.marks.every((m) => m === 0)).toBe(true);
    expect(back.puffs).toBe(3);
    expect(restorePlay(A, save?.levels['30']).marks[5]).toBe(1);
  });
});

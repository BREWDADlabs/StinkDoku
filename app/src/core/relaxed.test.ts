import { describe, expect, it } from 'vitest';
import { createPlay, placeDragon, type Play } from './board';
import { diffPlay } from './feedback';
import { levelPuzzle } from './levels';
import { defaultSave } from '../platform/saveTypes';
import { recordWin } from './winning';

const wrongCell = (p: ReturnType<typeof createPlay>): number => ((p.puzzle.solution[0] as number) === 0 ? 1 : 0);

describe('relaxed play', () => {
  it('a wrong dragon is counted but costs no puff and never loses the game', () => {
    let p: Play = { ...createPlay(levelPuzzle(1)), relaxed: true };
    for (let i = 0; i < 10; i++) p = placeDragon(p, wrongCell(p));
    expect(p.puffs).toBe(3);
    expect(p.lost).toBe(false);
    expect(p.wrongs).toBe(10);
  });
  it('without it a wrong dragon still costs a puff and three lose', () => {
    let p = createPlay(levelPuzzle(1));
    for (let i = 0; i < 3; i++) p = placeDragon(p, wrongCell(p));
    expect(p.puffs).toBe(0);
    expect(p.lost).toBe(true);
  });
  it('still says "wrong" so the puff effect and sound play', () => {
    const before = { ...createPlay(levelPuzzle(1)), relaxed: true };
    const cell = wrongCell(before);
    const events = diffPlay(before, placeDragon(before, cell), cell);
    expect(events.map((e) => e.type)).toContain('wrong');
  });
  it('a relaxed win earns one flame at most; a normal one keeps three', () => {
    const win = { mode: 'campaign' as const, level: 1, date: null, puffs: 3, hintsUsed: 0, seconds: 30, n: 4 };
    expect(recordWin(defaultSave(), { ...win, relaxed: true }).result.stars).toBe(1);
    expect(recordWin(defaultSave(), win).result.stars).toBe(3);
    expect(recordWin(defaultSave(), { ...win, relaxed: true, puffs: 1, hintsUsed: 3 }).result.stars).toBe(1);
  });
});

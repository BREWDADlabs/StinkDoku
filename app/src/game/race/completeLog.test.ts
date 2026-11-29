import { describe, expect, it } from 'vitest';
import { createPlay, placeDragon, type Play } from '../../core/board';
import { generate } from '../../core/puzzle';
import { completeLog } from './controller';

const puzzle = generate(6, 12345);
function solved(): Play {
  let play = createPlay(puzzle, 3);
  puzzle.solution.forEach((col, row) => (play = placeDragon(play, row * puzzle.n + col)));
  return play;
}

describe('the move log as sent', () => {
  it('adds the last dragon when its move had not reached the log yet (the finish was noticed first)', () => {
    const cells = puzzle.solution.map((col, row) => row * puzzle.n + col);
    const log = cells.slice(0, 5).map((cell, i): [number, number, string] => [1000 * (i + 1), cell, 'd']);
    const sent = completeLog(log, solved(), 6200);
    expect(sent.filter((e) => e[2] === 'd').map((e) => e[1])).toEqual(cells);
    expect(sent.at(-1)).toEqual([6200, cells[5], 'd']);
  });

  it('leaves a complete log alone, and never goes back in time', () => {
    const cells = puzzle.solution.map((col, row) => row * puzzle.n + col);
    const log = cells.map((cell, i): [number, number, string] => [1000 * (i + 1), cell, 'd']);
    expect(completeLog(log, solved(), 9000)).toEqual(log);
    const short = log.slice(0, 5);
    expect(completeLog(short, solved(), 10).at(-1)?.[0]).toBe(5000);
  });
});

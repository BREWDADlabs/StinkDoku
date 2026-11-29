// No hint is ever wrong. On campaign levels, daily boards, the lesson boards and fresh random boards, from an empty
// board and from boards half solved, heavily scratched, and scratched wrongly, every hint is checked by a judge that
// does not use the solver (hintJudge.ts): the move is right, the square is still open, the sentence is the one that
// really forces the move, the right dragon speaks, the words are whole, and following the hints finishes the board.
import { describe, expect, it } from 'vitest';
import { en } from '../brand/strings/en';
import { hintText } from '../game/play/hintText';
import { createPlay, paintCells, placeDragon, tapCell, undo, type Play } from './board';
import { dailyPuzzle } from './daily';
import { hintFaults } from './hintJudge';
import { pickHint, type Hint } from './hints';
import { LESSONS } from './lessons';
import { levelPuzzle } from './levels';
import { generate, type Puzzle } from './puzzle';
import { hashString, rng } from './rng';

const follow = (play: Play, h: Hint): Play =>
  h.kind === 'fixMark' ? tapCell(play, h.cells[0] as number, 0) : h.placement ? placeDragon(play, h.cells[0] as number) : paintCells(play, h.cells, 'x');

const solutionCell = (p: Puzzle, row: number): number => row * p.n + (p.solution[row] as number);

/** A starting board: 0 empty, 1 half solved, 2 many right scratches, 3 a mix that includes scratches on real dragon squares. */
function startState(p: Puzzle, kind: number, random: () => number): Play {
  let play = createPlay(p, 99);
  const rows = [...Array(p.n).keys()];
  if (kind === 1 || kind === 3) for (const r of rows) if (random() < 0.45) play = placeDragon(play, solutionCell(p, r));
  if (kind >= 2) {
    for (let i = 0; i < p.n * p.n; i++) {
      if (play.marks[i] === 0 && solutionCell(p, Math.floor(i / p.n)) !== i && random() < (kind === 2 ? 0.5 : 0.2)) play = tapCell(play, i, 0);
    }
  }
  if (kind === 3) for (const r of rows) if (play.marks[solutionCell(p, r)] === 0 && random() < 0.4) play = tapCell(play, solutionCell(p, r), 0);
  return play;
}

/** Now and then the player does something of their own between hints: a right scratch, a wrong scratch, a true dragon, an undo. */
function wander(play: Play, random: () => number): Play {
  const p = play.puzzle;
  const roll = random();
  const cell = Math.floor(random() * p.n * p.n);
  const real = solutionCell(p, Math.floor(random() * p.n));
  if (roll < 0.08) return play.marks[cell] === 0 && solutionCell(p, Math.floor(cell / p.n)) !== cell ? tapCell(play, cell, 0) : play;
  if (roll < 0.12) return play.marks[real] === 0 ? tapCell(play, real, 0) : play;
  if (roll < 0.16) return placeDragon(play, real);
  return roll < 0.19 ? undo(play) : play;
}

/** Plays one board to the end on hints alone and returns every fault found. */
function walk(name: string, p: Puzzle, kind: number, random: () => number): string[] {
  const faults: string[] = [];
  let play = startState(p, kind, random);
  for (let turn = 0; turn < 900 && !play.done; turn++) {
    const hint = pickHint(play);
    if (!hint) return [...faults, `${name}: no hint on an unfinished board`];
    const text = hintText(hint);
    if (!(hint.textKey in en) || /\{|undefined|NaN|—/.test(text) || text.length > 125 || text.split('. ').length > 2) faults.push(`${name}: bad sentence "${text}"`);
    faults.push(...hintFaults(play, hint).map((f) => `${name} turn ${turn} (${hint.textKey}): ${f}`));
    const next = follow(play, hint);
    if (next === play) return [...faults, `${name}: following the hint changed nothing`];
    play = next.done ? next : wander(next, random);
  }
  return play.done ? faults : [...faults, `${name}: the hints did not finish the board`];
}

function boards(): [string, Puzzle][] {
  const out: [string, Puzzle][] = [];
  for (let level = 1; level <= 3250; level += level < 260 ? 12 : 83) out.push([`level ${level}`, levelPuzzle(level)]);
  for (const date of ['2026-11-03', '2026-11-28', '2026-12-01', '2026-12-03', '2026-12-05', '2026-12-06', '2027-02-28']) out.push([`daily ${date}`, dailyPuzzle(date)]);
  for (const l of LESSONS) out.push([`lesson ${l.id}`, { n: l.n, regions: l.regions, solution: l.solution }]);
  for (const n of [5, 6, 7, 8, 9]) for (let i = 0; i < 3; i++) out.push([`random ${n}x${n} #${i}`, generate(n, hashString(`hint-truth-${n}-${i}`))]);
  return out;
}

describe('no hint is ever wrong', () => {
  it('from empty, half solved, heavily scratched and wrongly scratched boards, every hint is true and the hints finish the board', () => {
    const faults: string[] = [];
    const random = rng(20261128);
    for (const [name, p] of boards()) for (let kind = 0; kind < 4; kind++) faults.push(...walk(`${name}, start ${kind}`, p, kind, random));
    expect(faults).toEqual([]);
  }, 600_000);

  it('the judge is not asleep: it catches a wrong square, a wrong sentence, a wrong speaker and a closed square', () => {
    const play = createPlay(levelPuzzle(40), 99);
    const hint = pickHint(play) as Hint;
    expect(hintFaults(play, hint)).toEqual([]);
    const realRow = hint.cells.includes(solutionCell(play.puzzle, 0)) ? 1 : 0;
    expect(hintFaults(play, { ...hint, cells: [solutionCell(play.puzzle, realRow)], placement: false }).join()).toContain('WRONG');
    expect(hintFaults(play, { ...hint, textKey: hint.textKey.includes('.row') ? hint.textKey.replace('.row', '.col') : 'hint.single.row' })).not.toEqual([]);
    expect(hintFaults(play, { ...hint, speaker: ((hint.speaker ?? 0) + 1) % play.puzzle.n }).join()).toContain('wrong speaker');
    const marked = paintCells(play, hint.cells, 'x');
    expect(hintFaults(marked, hint).join()).toContain('already marked');
  });
});

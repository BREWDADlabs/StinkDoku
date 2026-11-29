// The chain technique records why it crossed a square out, and the hint says it in words.
import { describe, expect, it } from 'vitest';
import { t } from '../brand/strings';
import { hintText } from '../game/play/hintText';
import { createPlay, paintCells, placeDragon, type Play } from './board';
import { CAMPAIGN2_CHAIN, CAMPAIGN2_FIRST } from './campaignTable2';
import { pickHint, type Hint } from './hints';
import { levelPuzzle } from './levels';
import { MAX_FORCED_SHOWN, solve, type ChainEvidence } from './solver';

const LEVEL = 1000; // CAMPAIGN2_CHAIN says this board needs 3 chain steps
const touching = (n: number, a: number, b: number): boolean =>
  Math.abs(Math.floor(a / n) - Math.floor(b / n)) <= 1 && Math.abs((a % n) - (b % n)) <= 1;

describe('chain evidence in the solver', () => {
  it('level 1000 is a chain level, and every chain step carries evidence while no other step does', () => {
    expect(parseInt(CAMPAIGN2_CHAIN[LEVEL - CAMPAIGN2_FIRST] as string, 36)).toBe(3);
    const p = levelPuzzle(LEVEL);
    const r = solve(p.n, p.regions);
    expect(r.uses.chain).toBe(3);
    for (const step of r.steps) expect(step.chain !== undefined).toBe(step.technique === 'chain');
  });

  it('records the supposed square, a short list of forced dragons that fit with it, and a real dead end', () => {
    const p = levelPuzzle(LEVEL);
    for (const step of solve(p.n, p.regions).steps) {
      const ev = step.chain as ChainEvidence | undefined;
      if (!ev) continue;
      expect(step.eliminate).toEqual([ev.supposed]);
      expect(p.solution[Math.floor(ev.supposed / p.n)]).not.toBe(ev.supposed % p.n);
      expect(ev.forced.length).toBeLessThanOrEqual(MAX_FORCED_SHOWN);
      expect(ev.forced.length).toBe(Math.min(ev.forcedTotal, MAX_FORCED_SHOWN));
      const group = [ev.supposed, ...ev.forced];
      for (const [i, a] of group.entries()) {
        for (const b of group.slice(i + 1)) {
          const clash = Math.floor(a / p.n) === Math.floor(b / p.n) || a % p.n === b % p.n || p.regions[a] === p.regions[b] || touching(p.n, a, b);
          expect(clash).toBe(false);
        }
      }
      expect(ev.deadEnd.index).toBeGreaterThanOrEqual(0);
      expect(ev.deadEnd.index).toBeLessThan(p.n);
    }
  });
});

function firstChainHint(): Hint {
  let play: Play = createPlay(levelPuzzle(LEVEL), 99);
  for (let guard = 0; guard < 400 && !play.done; guard++) {
    const hint = pickHint(play) as Hint;
    if (hint.technique === 'chain') return hint;
    play = hint.placement ? placeDragon(play, hint.cells[0] as number) : paintCells(play, hint.cells, 'x');
  }
  throw new Error('no chain hint on level ' + LEVEL);
}

describe('the chain hint says why', () => {
  it('says what is forced by the numbers on the board and names the line that runs out, in two short sentences', () => {
    const hint = firstChainHint();
    const text = hintText(hint);
    expect(text).toBe('A dragon here would force a dragon at 1. Then column 6 has no place left, so this square is out.');
    expect(text.split('. ').length).toBeLessThanOrEqual(2);
    expect(text).not.toMatch(/—|\{/);
  });

  it('rings the supposed square and lights only the line that runs out, as the dead end', () => {
    const hint = firstChainHint();
    expect(hint.why?.deadEnd).toEqual({ kind: 'col', index: 5 });
    expect(hint.why?.forcedShown).toBe(1);
    expect(hint.cells).toEqual([7]);
    const { ghosts, ...lit } = hint.highlight;
    expect(lit).toEqual({ rows: [], cols: [5], regions: [], cells: [7], deadEnd: true });
    expect(ghosts).toHaveLength(2);
  });

  it('gives the board the imagined dragons: the supposed square first, then the forced ones numbered in order', () => {
    const hint = firstChainHint();
    expect(hint.highlight.ghosts).toEqual([
      { cell: 7, order: 0 },
      { cell: 69, order: 1 },
    ]);
    // A plain hint has none: the first hint on the same board lights its lines softly, with no dead end.
    const first = pickHint(createPlay(levelPuzzle(LEVEL), 99)) as Hint;
    expect(first.technique).not.toBe('chain');
    expect(first.highlight.ghosts).toBeUndefined();
    expect(first.highlight.deadEnd).toBeUndefined();
  });

  it('picks the what-if that is easiest to follow: the grader takes the first in reading order (four forced dragons here), the hint the shortest', () => {
    const p = levelPuzzle(LEVEL);
    const graded = solve(p.n, p.regions).steps.find((s) => s.chain)?.chain as ChainEvidence;
    expect(graded.supposed).toBe(0);
    expect(graded.forcedTotal).toBeGreaterThanOrEqual(4);
    const hint = firstChainHint();
    expect(hint.why?.forcedTotal).toBe(1);
    expect(hint.textKey).toBe('hint.chain.1'); // no cross-outs needed between the dragons, so the plain sentence
  });

  it('has a sentence variant for every count of forced dragons, none with a missing word', () => {
    const params = { n: 4, more: '', line: 'column 2' };
    for (const k of ['0', '1', '2', 'many', 'quiet.0', 'quiet.1', 'quiet.2', 'quiet.many']) {
      const text = t(`hint.chain.${k}` as never, params);
      expect(text, k).not.toMatch(/\{|—/);
      expect(text, k).toContain('column 2');
      expect(text.split('. ').length, k).toBeLessThanOrEqual(2);
    }
  });
});

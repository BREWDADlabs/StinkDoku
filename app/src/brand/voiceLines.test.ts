import { describe, expect, it } from 'vitest';
import { lineFor, MORE_LINES, type LineKind } from './voiceLines';
import { VOICES } from './voices';

const KINDS: LineKind[] = ['win', 'mistake', 'hint', 'marked', 'yawn'];
const all = VOICES.flatMap((_, slot) => KINDS.flatMap((kind) => [0, 1, 2].map((n) => lineFor(slot, kind, n))));

describe('the dragons have more than one thing to say', () => {
  it('three different lines per dragon per moment, taken in turn', () => {
    expect(MORE_LINES).toHaveLength(VOICES.length);
    VOICES.forEach((_, slot) => KINDS.forEach((kind) => {
      expect(new Set([0, 1, 2].map((n) => lineFor(slot, kind, n))).size, `${slot} ${kind}`).toBe(3);
      expect(lineFor(slot, kind, 3)).toBe(lineFor(slot, kind, 0));
    }));
  });
  it('no two lines in the game are the same, or open the way another dragon’s does with "Take your time"', () => {
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter((line) => line.startsWith('Take your time'))).toHaveLength(1);
  });
  it('no added hint line is longer than the longest first one, which the hint panel is laid out for', () => {
    const longest = Math.max(...VOICES.map((v) => v.hint.length));
    expect(VOICES.flatMap((_, slot) => [1, 2].map((n) => lineFor(slot, 'hint', n))).filter((l) => l.length > longest)).toEqual([]);
  });
  it('keeps to the copy rules, and a mistake line ends as a sentence so the reason can follow', () => {
    expect(all.filter((l) => /sudoku|statement|kids|luck|fortune|charm|gambl|bet\b|scary|stupid|dumb|idiot|loser|[a-z]our\b.*colour/i.test(l))).toEqual([]);
    VOICES.forEach((_, slot) => [0, 1, 2].forEach((n) => expect(lineFor(slot, 'mistake', n)).toMatch(/[.?!]$/)));
  });
});

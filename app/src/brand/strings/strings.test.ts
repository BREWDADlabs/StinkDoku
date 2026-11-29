import { describe, expect, it } from 'vitest';
import { en } from './en';
import { plural, t, type StringKey } from './index';

const entries = Object.entries(en) as [StringKey, string][];

describe('wording rules', () => {
  it('no value says "kids", "family-friendly" or names the number puzzle that is not in the game', () => {
    for (const [key, value] of entries) {
      expect(value, key).not.toMatch(/\bkids?\b/i);
      expect(value, key).not.toMatch(/family[- ]friendly/i);
      expect(value, key).not.toMatch(/sudoku/i);
    }
  });

  it('the word "den" appears only under keys starting story.', () => {
    for (const [key, value] of entries) {
      if (/\bdens?\b/i.test(value)) expect(key.startsWith('story.'), key).toBe(true);
    }
  });

  it('uses level, daily and race wording (no "stage", "puzzle of the day" or "round")', () => {
    for (const [key, value] of entries) expect(value, key).not.toMatch(/\bstage\b|puzzle of the day|\bround\b/i);
  });

  it('keeps the dragon voice', () => {
    expect(en['lose.title']).toBe('Out of puff');
  });

  it('every value is a non-empty string and keys are unique by construction', () => {
    for (const [key, value] of entries) expect(value.trim().length, key).toBeGreaterThan(0);
  });
});

describe('hint wording', () => {
  it('has one sentence per technique, as specified', () => {
    expect(en['hint.single']).toBe('Only one square is left for this one.');
    expect(en['hint.line']).toBe('This color only fits in this row, so the rest of the row is out.');
    expect(en['hint.reach']).toBe('A dragon here would leave another color with nowhere to go.');
    expect(en['hint.set']).toBe('These colors need exactly these rows, so nothing else fits in them.');
    expect(en['hint.fixMark']).toBe('This scratch is hiding a good spot. Clear it.');
  });

  it('has a sentence for each way a technique works: which line, and which side is shut in the other', () => {
    expect(en['hint.single.col']).toBe('This column has one open square left.');
    expect(en['hint.line.col.colors']).toBe('This color only fits in this column, so the rest of the column is out.');
    expect(en['hint.line.row.lines']).toBe('This row’s open squares are all one color, so that color’s dragon goes in this row. The rest of the color is out.');
    expect(t('hint.set.row.colors', { n: 2 })).toBe('These 2 colors only fit in these 2 rows. They fill those rows, so nothing else fits in them.');
    expect(t('hint.set.col.lines', { n: 3 })).toBe('These 3 columns only have open squares in these 3 colors. They use up those colors, so the rest of each color is out.');
    expect(t('hint.reach.why', { line: 'row 3' })).toBe('A dragon here would leave row 3 with no place left. So this square is out.');
  });

  it('a single hint stays on one line on a small phone: no longer than the sentence it replaced (37 characters)', () => {
    // Longer, it wraps to a second line under a coached board at 375 px wide and the page grows taller than the screen (app/e2e/board-still.spec.ts).
    for (const key of ['hint.single.row', 'hint.single.col', 'hint.single.area'] as const) expect(en[key].length, key).toBeLessThanOrEqual(en['hint.single'].length);
  });

  it('every hint sentence is short enough for its panel: two sentences and 125 characters at most, no em dash', () => {
    const fill = { n: 4, more: en['hint.chain.more'], line: 'the lavender area' };
    for (const [key, value] of entries) {
      if (!key.startsWith('hint.') || key === 'hint.chain.more') continue;
      const text = value.replace(/\{(\w+)\}/g, (_, name: keyof typeof fill) => String(fill[name]));
      expect(text.length, key).toBeLessThanOrEqual(125);
      expect(text.split('. ').length, key).toBeLessThanOrEqual(2);
      expect(text, key).not.toMatch(/—|\{/);
    }
  });
});

describe('t() and plural()', () => {
  it('fills placeholders and leaves unknown ones visible', () => {
    expect(t('home.streak', { n: 4 })).toBe('4-day streak');
    expect(t('home.streak')).toBe('{n}-day streak');
    expect(t('home.streak', { other: 'x' })).toBe('{n}-day streak');
  });

  it('an unknown key returns the key', () => {
    expect(t('nope.nothing' as StringKey)).toBe('nope.nothing');
  });

  it('plural picks the singular for exactly one', () => {
    expect(plural(1, 'hint.leftOne', 'hint.left')).toBe('1 hint left');
    expect(plural(2, 'hint.leftOne', 'hint.left')).toBe('2 hints left');
  });
});

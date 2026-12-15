import { describe, expect, it } from 'vitest';
import { h2hDefaultSize } from './h2hSize';

const NEW = { unlocked: 1, levels: {} };
const PLAYED = { unlocked: 12, levels: { '1': { done: true } } };

describe('the room size a Friends menu opens on', () => {
  it('is 6x6 only for a truly new save with nothing picked', () => {
    expect(h2hDefaultSize(NEW, undefined)).toBe(6);
    expect(h2hDefaultSize(NEW, {})).toBe(6);
  });
  it('is 9x9 for any existing save with nothing picked (what it always was)', () => {
    expect(h2hDefaultSize(PLAYED, undefined)).toBe(9);
    expect(h2hDefaultSize({ unlocked: 1, levels: { '1': { done: true } } }, undefined)).toBe(9);
    expect(h2hDefaultSize({ unlocked: 5, levels: {} }, undefined)).toBe(9);
  });
  it('is a linked device\'s restored progress: an existing save, so 9x9', () => {
    expect(h2hDefaultSize(PLAYED, { v: 1 })).toBe(9);
  });
  it('is the size the player picked last, when it is one of the offered sizes', () => {
    expect(h2hDefaultSize(NEW, 8)).toBe(8);
    expect(h2hDefaultSize(PLAYED, 7)).toBe(7);
    expect(h2hDefaultSize(PLAYED, 5)).toBe(9);
    expect(h2hDefaultSize(NEW, 'x' as unknown)).toBe(6);
  });
});

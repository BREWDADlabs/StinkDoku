import { describe, expect, it } from 'vitest';
import { FIRST_LEVEL, TUTORIAL_LEVELS, inTutorial, levelName, levelNameLower, shownNumber } from './numbering';

describe('level names on screen', () => {
  it('stored levels 1 to 10 are the tutorial', () => {
    expect(TUTORIAL_LEVELS).toBe(10);
    expect([1, 5, 10].every(inTutorial)).toBe(true);
    expect([0, 11, 250].some(inTutorial)).toBe(false);
    expect(levelName(1)).toBe('Tutorial 1');
    expect(levelName(10)).toBe('Tutorial 10');
  });

  it('stored level 11 is Level 1, and every later level is ten lower than its stored number', () => {
    expect(FIRST_LEVEL).toBe(11);
    expect(levelName(11)).toBe('Level 1');
    expect(levelName(25)).toBe('Level 15');
    expect(levelName(31)).toBe('Level 21');
    expect(shownNumber(260)).toBe(250);
    expect(levelNameLower(12)).toBe('level 2');
    expect(levelNameLower(3)).toBe('tutorial 3');
  });
});

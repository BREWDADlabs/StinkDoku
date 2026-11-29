import { describe, expect, it } from 'vitest';
import { countSolutions } from './puzzle';
import { FIRST_LESSON_LEVEL, LESSONS, lessonDue, withLesson, lessonsTaughtBy } from './lessons';
import { solve } from './solver';

describe('Dragon School lessons', () => {
  it('has the five lessons in order', () => {
    expect(LESSONS.map((l) => l.id)).toEqual(['single', 'line', 'reach', 'set', 'chain']);
  });
  for (const lesson of LESSONS) {
    it(`${lesson.id}: one solution, solved by logic, and needs exactly this technique`, () => {
      const found = countSolutions(lesson.n, lesson.regions, 2);
      expect(found.count).toBe(1);
      expect(found.first).toEqual(lesson.solution);
      const r = solve(lesson.n, lesson.regions);
      expect(r.solved).toBe(true);
      expect(r.tier).toBe(lesson.tier);
      expect(r.uses[lesson.id]).toBeGreaterThan(0);
    });
  }
  it('opens the first lesson a level needs that is not done', () => {
    expect(lessonDue(FIRST_LESSON_LEVEL, 0, [])?.id).toBe('single');
    expect(lessonDue(30, 1, ['single'])?.id).toBe('line');
    expect(lessonDue(80, 3, ['single', 'line'])?.id).toBe('reach');
    expect(lessonDue(80, 3, ['single', 'line', 'reach', 'set'])).toBeNull();
    expect(lessonDue(30, 1, ['single', 'line'])).toBeNull();
  });
  it('never opens before the coached levels', () => {
    for (const level of [1, 2, 3]) expect(lessonDue(level, 3, [])).toBeNull();
  });
  it('records a lesson once', () => {
    expect(withLesson(['single'], 'line')).toEqual(['single', 'line']);
    expect(withLesson(['single'], 'single')).toEqual(['single']);
  });
});

describe('lessons a stretch of levels teaches (used when the tutorial is skipped)', () => {
  it('is every lesson up to the hardest technique those levels need, counting from the first lesson level', () => {
    expect(lessonsTaughtBy(10, () => 0)).toEqual(['single']);
    expect(lessonsTaughtBy(10, (level) => (level === 9 ? 2 : 0))).toEqual(['single', 'line', 'reach']);
    expect(lessonsTaughtBy(10, () => 3)).toEqual(['single', 'line', 'reach', 'set']);
  });

  it('levels before the first lesson level teach none (the coach covers them)', () => {
    expect(lessonsTaughtBy(3, () => 3)).toEqual([]);
  });
});

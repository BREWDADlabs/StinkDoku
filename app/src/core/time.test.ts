import { describe, expect, it } from 'vitest';
import { formatTime } from './time';

describe('formatTime', () => {
  it('shows minutes and two-digit seconds', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(9)).toBe('0:09');
    expect(formatTime(75)).toBe('1:15');
    expect(formatTime(600)).toBe('10:00');
    expect(formatTime(3725)).toBe('62:05');
  });

  it('floors fractions and clamps negatives', () => {
    expect(formatTime(59.9)).toBe('0:59');
    expect(formatTime(-5)).toBe('0:00');
  });
});

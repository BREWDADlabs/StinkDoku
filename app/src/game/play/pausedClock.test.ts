import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the paused clock', () => {
  it('is a calm color, not the red of a warning', () => {
    const css = readFileSync('app/src/game/play/play.css', 'utf8');
    const rule = css.split('\n').find((l) => l.startsWith('.time.paused')) ?? '';
    expect(rule).not.toBe('');
    expect(rule).not.toContain('pause-red');
    expect(rule).toContain('var(--sub)');
  });
});

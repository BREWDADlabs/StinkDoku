import { describe, it, expect } from 'vitest';
import { tapHintDue, TAP_HINT_TEXT, KEY_TAPHINT } from './taphint';

describe('double-tap hint for new players', () => {
  it('shows on the second claw mark when no dragon has ever been placed', () => {
    expect(tapHintDue(1, 0, null)).toBe(false);
    expect(tapHintDue(2, 0, null)).toBe(true);
    expect(tapHintDue(3, undefined, null)).toBe(true);
  });
  it('never shows twice, and never to someone who has placed a dragon', () => {
    expect(tapHintDue(2, 0, '1')).toBe(false);
    expect(tapHintDue(5, 1, null)).toBe(false);
    expect(tapHintDue(5, 12, null)).toBe(false);
  });
  it('has the stored key and the wording', () => {
    expect(KEY_TAPHINT).toBe('stinky-taphint');
    expect(TAP_HINT_TEXT).toMatch(/double-tap/i);
  });
});

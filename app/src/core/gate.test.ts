import { describe, expect, it } from 'vitest';
import { MAX_TESTER_CODE_LENGTH, isTesterYes, normalizeTesterCode } from './gate';

describe('tester gate', () => {
  it('trims and lowers the typed code, and drops an empty or overlong one', () => {
    expect(normalizeTesterCode('  Ember-Cloud-Claw-47 ')).toBe('ember-cloud-claw-47');
    for (const t of ['', '   ', null, undefined, 'x'.repeat(MAX_TESTER_CODE_LENGTH + 1)]) expect(normalizeTesterCode(t)).toBe('');
  });
  it('only an explicit { ok: true } is a yes', () => {
    expect(isTesterYes({ ok: true })).toBe(true);
    for (const a of [{ ok: false }, { ok: 'true' }, { ok: 1 }, {}, null, undefined, true, 'yes']) expect(isTesterYes(a)).toBe(false);
  });
});

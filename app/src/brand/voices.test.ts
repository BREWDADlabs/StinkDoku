import { describe, expect, it } from 'vitest';
import { DRAGONS } from './dragons';
import { VOICES } from './voices';

describe('dragon voices', () => {
  it('has one voice per dragon, with a different name and a line for win, mistake and hint', () => {
    expect(VOICES).toHaveLength(DRAGONS.length);
    expect(new Set(VOICES.map((v) => v.name)).size).toBe(VOICES.length);
    for (const v of VOICES) expect([v.name, v.win, v.mistake, v.hint, v.marked, v.yawn].every((x) => x.length > 0)).toBe(true);
  });

  it('keeps every line gentle: no luck, gambling, scary or put-down words', () => {
    const bad = /luck|fortune|charm|gambl|bet\b|ghost|scary|stupid|dumb|idiot|loser/i;
    for (const v of VOICES) expect([v.win, v.mistake, v.hint, v.marked, v.yawn].filter((x) => bad.test(x))).toEqual([]);
  });
});

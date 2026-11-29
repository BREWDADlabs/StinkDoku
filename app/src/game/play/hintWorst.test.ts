// The layout specs (e2e/duo-hints.spec.ts) test the longest sentences the game can say, kept in e2e/hintWorst.ts. This
// keeps that list true: every string in it is what the game says now, and no sentence a hint, the coach or a lesson can
// make is longer than the longest one listed for it. (Length is counted in characters; the widest on screen is chosen
// when the list is made and is listed beside the longest.)
import { describe, expect, it } from 'vitest';
import { COACH_WORST, HINT_WORST, SCHOOL_CLEAR, VOICE_WORST } from '../../../e2e/hintWorst';
import { DRAGONS } from '../../brand/dragons';
import { en } from '../../brand/strings/en';
import { VOICES } from '../../brand/voices';
import type { Hint } from '../../core/hints';
import type { DeadEnd } from '../../core/solver';
import { hintText } from './hintText';

const E = en as Record<string, string>;
const HINT_KEY = /^hint\.(chain|reach|single|line|set|fixMark|fallback)/;

/** Every sentence a hint key can make: each line that can run dry, 1 to 4 numbered dragons, and a set of 2 to 8 colors. */
function everySentence(): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = [];
  const ends: DeadEnd[] = [...Array(9).keys()].flatMap((index): DeadEnd[] => [{ kind: 'row', index }, { kind: 'col', index }]).concat(DRAGONS.map((_, index): DeadEnd => ({ kind: 'region', index })));
  for (const key of Object.keys(E).filter((k) => HINT_KEY.test(k) && k !== 'hint.chain.more')) {
    const base = { kind: 'step', cells: [], highlight: {}, textKey: key } as unknown as Hint;
    if (/\{line\}/.test(E[key] as string)) {
      for (const deadEnd of ends) for (const shown of [0, 1, 2, 3, 4]) out.push({ key, text: hintText({ ...base, why: { forcedShown: shown, forcedTotal: shown > 2 ? shown + 1 : shown, deadEnd } }) });
    } else for (const count of /\{n\}/.test(E[key] as string) ? [2, 3, 4, 5, 6, 7, 8] : [undefined]) out.push({ key, text: hintText({ ...base, count }) });
  }
  return out;
}

describe('the longest sentences the layout specs test', () => {
  const all = everySentence();
  it('every hint sentence in the list is one the game can say, and no hint key can say a longer one', () => {
    for (const { key, text } of HINT_WORST) expect(all.filter((s) => s.key === key).map((s) => s.text), `${key} no longer says: ${text}`).toContain(text);
    // Two keys can say the same sentence (hint.chain.0 and hint.reach.why), and the list holds it once.
    const listed = new Set(HINT_WORST.map((w) => w.text));
    for (const key of new Set(all.map((s) => s.key))) {
      const longest = all.filter((s) => s.key === key).reduce((a, s) => (s.text.length > a.length ? s.text : a), '');
      expect(listed.has(longest) || Math.max(0, ...HINT_WORST.filter((w) => w.key === key).map((w) => w.text.length)) >= longest.length, `${key}: a longer sentence than the one the layout specs test: ${longest}`).toBe(true);
    }
  });

  it('the coach and lesson lines in the list are what the game says, and none is longer than the longest listed', () => {
    for (const { key, text } of [...COACH_WORST, SCHOOL_CLEAR]) expect(E[key], key).toBe(text);
    const lines = Object.keys(E).filter((k) => /^(coach\.|school\.next\.)/.test(k) && !/^coach\.(skip|playedBefore|mascot)$/.test(k));
    const longest = Math.max(...lines.map((k) => (E[k] as string).length));
    expect(Math.max(...COACH_WORST.map((w) => w.text.length)), 'a coach line is longer than the longest the layout specs test').toBeGreaterThanOrEqual(longest);
  });

  it('the dragon line over a hint is the longest name and the longest opening line', () => {
    expect(VOICE_WORST.name.length).toBe(Math.max(...VOICES.map((v) => v.name.length)));
    expect(VOICES.map((v) => v.name)).toContain(VOICE_WORST.name);
    expect(VOICE_WORST.line.length).toBe(Math.max(...VOICES.map((v) => v.hint.length)));
    expect(VOICES.map((v) => v.hint)).toContain(VOICE_WORST.line);
  });
});

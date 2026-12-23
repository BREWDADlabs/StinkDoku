import { dragonInfo } from '../../brand/dragons';
import { t, type StringKey } from '../../brand/strings';
import type { ChainWhy, Hint } from '../../core/hints';

/** The line that ran dry, in words: "row 3", "column 2", "the peach area". The board tints that line, so the words stay short. */
export function deadEndWords({ kind, index }: ChainWhy['deadEnd']): string {
  if (kind === 'row') return `row ${index + 1}`;
  if (kind === 'col') return `column ${index + 1}`;
  return `the ${dragonInfo(index).region} area`;
}

const spot = (cell: number, n: number): string => `row ${Math.floor(cell / n) + 1}, column ${(cell % n) + 1}`;

/**
 * Where a hint points, in words, for a screen reader: the board shows it with colors and numbered ghosts, and a
 * reader of the sentence alone cannot tell which square "this square" is.
 */
export function hintWhere(hint: Hint, n: number): string {
  const cells = hint.cells ?? [];
  const shown = cells.slice(0, 6).map((c) => spot(c, n)).join('; ');
  const more = cells.length > 6 ? `; and ${cells.length - 6} more` : '';
  let out = cells.length === 0 ? '' : `${cells.length === 1 ? 'Square' : 'Squares'}: ${shown}${more}.`;
  const ghosts = (hint.highlight?.ghosts ?? []).filter((g) => g.order > 0);
  if (ghosts.length > 0) out += `${out ? ' ' : ''}Imagined dragons: ${ghosts.map((g) => `${g.order} at ${spot(g.cell, n)}`).join('; ')}.`;
  return out;
}

/**
 * The sentence a hint panel shows: the fallback hint's ready-made reason, or the technique's sentence. A "what if" sentence names the line that
 * runs out and uses the numbers on the board's imagined dragons (1, 2, 3...); a set's sentence says how many colors it has.
 */
export function hintText(hint: Hint): string {
  if (hint.reason) return hint.reason;
  const why = hint.why;
  if (!why) return t(hint.textKey as StringKey, hint.count === undefined ? undefined : { n: hint.count });
  // A hint stored without forcedShown (in a game put aside for a friend match by a version that did not number the
  // imagined dragons) falls back to the board's limit: it shows at most four.
  const shown = Number.isInteger(why.forcedShown) ? why.forcedShown : Math.min(why.forcedTotal, 4);
  const more = why.forcedTotal > shown ? t('hint.chain.more') : '';
  return t(hint.textKey as StringKey, { n: shown, more, line: deadEndWords(why.deadEnd) });
}

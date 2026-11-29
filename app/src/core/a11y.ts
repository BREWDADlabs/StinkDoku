// Board accessibility helpers: what a screen reader says for a cell, and the texture class of an area. Pure.

/** Spoken state of one board cell. mark: 0 empty, 1 marked (claw scratches), 2 dragon. */
export function markName(mark: number): string {
  return mark === 2 ? 'dragon' : mark === 1 ? 'marked' : 'empty';
}

/**
 * Accessible label of one board cell, e.g. "Row 3, column 5, empty, colored area 2".
 * `row` and `col` are 0-based, `region` is the 0-based colored area; both are announced 1-based.
 */
export function cellLabel(row: number, col: number, mark: number, region: number, hint?: 'point' | 'scratch'): string {
  const base = `Row ${row + 1}, column ${col + 1}, ${markName(mark)}, colored area ${region + 1}`;
  // A square the hint or the coach points at is announced as such, so it is not just another empty square.
  return hint === 'scratch' ? `${base}, hinted square, scratch it out` : hint === 'point' ? `${base}, hinted square` : base;
}

/** Number of distinct textures for the color-blind pattern option (one per palette color). */
export const PATTERN_COUNT = 9;

/** CSS class (p0..p8) giving a colored area its own texture when patterns are on. */
export function patternClass(region: number): string {
  return 'p' + (((region % PATTERN_COUNT) + PATTERN_COUNT) % PATTERN_COUNT);
}

// Board accessibility helpers. Pure — no DOM — so they are unit-tested.

/** Spoken state of one board cell. mark: 0 empty, 1 marked (claw scratches), 2 dragon. */
export function markName(mark) {
  return mark === 2 ? 'dragon' : mark === 1 ? 'marked' : 'empty';
}

/**
 * Accessible label of one board cell, e.g. "Row 3, column 5, empty, colored area 2".
 * `row`/`col` are 0-based, `region` is the 0-based colored area; both are announced 1-based.
 */
export function cellLabel(row, col, mark, region) {
  return `Row ${row + 1}, column ${col + 1}, ${markName(mark)}, colored area ${region + 1}`;
}

/** Number of distinct textures for the colour-blind pattern option (one per palette colour). */
export const PATTERN_COUNT = 10;

/** CSS class (p0..p9) giving a colored area its own texture when patterns are on. */
export function patternClass(region) {
  return 'p' + (((region % PATTERN_COUNT) + PATTERN_COUNT) % PATTERN_COUNT);
}

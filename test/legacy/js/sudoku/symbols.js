// Daily Sudoku — the ONE place that turns a puzzle digit (1-9) into what the player sees.
//
// Puzzle data, game state, saves, checking and keyboard input always use digits 1-9.
// Only drawing goes through a symbol set, so dragon art can replace the numbers later by
// passing a different set to createSudokuView({ symbols }) — no game-logic change.
//
// A symbol set is { id, name, items: { 1: item, ..., 9: item } } where each item is
//   { text: 'A' }                        a glyph or short text, or
//   { img: 'art/sudoku/red.svg', alt }   a local image (relative path under the app)
// plus an optional spoken name `say` (screen readers; defaults to alt / text).

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOCAL_IMG = /^(?:\.\/)?[a-z0-9][a-z0-9/_.-]{0,120}\.(?:svg|png|webp)$/i;
const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Validates a set and freezes it. Throws on anything that isn't nine distinct, drawable symbols. */
export function makeSymbolSet({ id, name, items } = {}) {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(id)) throw new Error('symbol set needs an id');
  if (!items || typeof items !== 'object') throw new Error('symbol set needs items 1-9');
  const out = {};
  const seen = new Set();
  for (const d of DIGITS) {
    const it = items[d];
    if (!it || typeof it !== 'object') throw new Error(`symbol for ${d} is missing`);
    let item;
    if (typeof it.img === 'string') {
      if (!LOCAL_IMG.test(it.img) || it.img.includes('..') || it.img.includes('//')) throw new Error(`symbol ${d}: image must be a local relative path`);
      if (typeof it.alt !== 'string' || !it.alt.trim()) throw new Error(`symbol ${d}: image needs alt text`);
      item = { img: it.img, say: String(it.say || it.alt) };
    } else if (typeof it.text === 'string' && it.text.length >= 1 && it.text.length <= 3) {
      item = { text: it.text, say: String(it.say || it.text) };
    } else throw new Error(`symbol ${d} needs text (1-3 chars) or img`);
    const key = item.img || item.text;
    if (seen.has(key)) throw new Error(`symbol ${d} repeats another symbol`);
    seen.add(key);
    out[d] = Object.freeze(item);
  }
  return Object.freeze({ id, name: String(name || id), items: Object.freeze(out) });
}

/** Default: plain numbers. */
export const DIGIT_SYMBOLS = makeSymbolSet({
  id: 'digits', name: 'Numbers',
  items: Object.fromEntries(DIGITS.map(d => [d, { text: String(d) }])),
});

/** HTML for digit `d` (1-9) in a cell, note or key. Empty string for 0 / non-digits. */
export function symbolHtml(set, d) {
  const it = set && set.items[d];
  if (!it) return '';
  if (it.img) return `<img class="sdk-sym" src="${esc(it.img)}" alt="" draggable="false">`;
  return esc(it.text);
}

/** Spoken name for digit `d`, for aria-labels. */
export function symbolSay(set, d) {
  const it = set && set.items[d];
  return it ? it.say : '';
}

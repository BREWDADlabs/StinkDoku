// Responsive layout-mode selection.
//
// A pure function with no DOM access so it is unit-testable and, crucially, so it
// never depends on device model, user agent, UIUserInterfaceIdiom, or orientation
// strings. The Capacitor web view exposes none of those safely, and on Apple's
// foldable there is no hinge/fold signal at all, so layout is chosen from the only
// reliable input: the viewport's available width and height in CSS pixels.
//
//   'stacked' — tall/narrow: the current single-column phone layout.
//   'side'    — wide/near-square: the board on one side, controls in a side panel.

export const SIDE_MIN_WIDTH = 640;  // px — below this there is no room for a panel
export const SIDE_MIN_HEIGHT = 420; // px — a side column needs vertical room too
export const SIDE_MIN_ASPECT = 0.9; // width/height — roughly landscape or near-square

// Stacked phones keep the fixed single-column layout; at/above this width and
// height the stacked layout instead grows the board to fill the usable height
//. The height floor keeps landscape phones / short windows out of it.
export const STACKED_FILL_MIN_WIDTH = 700;
export const STACKED_FILL_MIN_HEIGHT = 480;

// Floor for the board square so it never collapses to an unusably small grid
// on degenerate/short containers.
export const MIN_BOARD = 240;

/**
 * @param {number} width  available viewport width in CSS px
 * @param {number} height available viewport height in CSS px
 * @returns {'stacked'|'side'}
 */
export function layoutMode(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 'stacked';
  if (w >= SIDE_MIN_WIDTH && h >= SIDE_MIN_HEIGHT && (w / h) >= SIDE_MIN_ASPECT) {
    return 'side';
  }
  return 'stacked';
}

/**
 * Whether this layout should expand the board to fill the available height
 * (side mode always; stacked mode only when big enough to be a tablet/desktop).
 * Narrow/tall phones keep the fixed single-column board so they are unchanged.
 * @param {'stacked'|'side'} mode
 * @param {number} width available viewport width in CSS px
 * @param {number} [height] available viewport height in CSS px
 * @returns {boolean}
 */
export function isFillLayout(mode, width, height) {
  const w = Number(width);
  const h = Number(height);
  if (mode === 'side') return true;
  if (mode !== 'stacked' || !Number.isFinite(w) || !Number.isFinite(h)) return false;
  return w >= STACKED_FILL_MIN_WIDTH && h >= STACKED_FILL_MIN_HEIGHT;
}

/**
 * Largest square board edge (CSS px) that fits inside an available rectangular
 * box — the board is always a square, so it is the smaller of the two dimensions,
 * never below `min`. Pure and unit-tested; the ResizeObserver feeds it the
 * measured `.board-stage` box and writes the result to the `--board` CSS var.
 * @param {number} boxWidth  available width in CSS px
 * @param {number} boxHeight available height in CSS px
 * @param {number} [min]
 * @returns {number}
 */
export function fitSquare(boxWidth, boxHeight, min = MIN_BOARD) {
  const w = Number(boxWidth);
  const h = Number(boxHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 0;
  return Math.max(min, Math.min(w, h));
}

/**
 * Side layout: width available to the board column — the shell's
 * content width minus the control panel and the gap between them. The board
 * column is then sized to the board, so the header and footer line up with the
 * board's left edge and the panel's right edge.
 * @param {number} innerWidth shell content width (CSS px, padding excluded)
 * @param {number} panelWidth width of the side panel (CSS px)
 * @param {number} gap column gap between board and panel (CSS px)
 * @returns {number} never negative; 0 for bad input
 */
export function sideBoardWidth(innerWidth, panelWidth, gap) {
  const v = Number(innerWidth) - Number(panelWidth) - Number(gap);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// ---- Head-to-head on a phone: make room for the opponent bar -------------------------------------
// In a match the opponent bar adds a row above the board. On a phone whose screen the normal game
// fills exactly, that pushed the bottom of the page (toolbar, footer) off the screen. The board gives
// up the missing height instead: at most MATCH_FIT_MAX px, and never below MIN_MATCH_BOARD.
export const MATCH_FIT_MAX = 28; // the bar's own height plus its gap; a phone that already scrolls loses no more than this
export const MIN_MATCH_BOARD = 256;

/**
 * Board width for a match on a stacked (phone) layout, or 0 when nothing needs to change.
 * @param {number} boardWidth current board width (CSS px)
 * @param {number} overflow how far the page is taller than the screen (CSS px)
 */
export function matchFitWidth(boardWidth, overflow) {
  const w = Number(boardWidth), over = Number(overflow);
  if (!Number.isFinite(w) || !Number.isFinite(over) || w <= 0 || over <= 0) return 0;
  return Math.max(MIN_MATCH_BOARD, Math.floor(w - Math.min(over, MATCH_FIT_MAX)));
}

// ---- Cell size on big boards (build 11: campaign tops out at 9x9) -------------------------------
// The board is a square CSS grid: a 4 px frame border, 1 px gaps between cells. These helpers mirror
// that arithmetic so the smallest cell on a phone is a tested number, not a guess.
export const BOARD_FRAME = 4;  // px, .board-frame border
export const CELL_GAP = 1;     // px, grid gap
export const MIN_CELL = 30;    // CSS px: the smallest cell we accept on a current phone (9x9 on a 393 pt phone is ~38)
export const STACKED_GUTTER = 16;   // px each side of the stacked shell (--gutter)
export const STACKED_MAX_WIDTH = 500; // px, stacked shell max width
export const STACKED_RESERVE = 410;   // px of non-board height (--reserve in index.html)

/** Side length of one cell for an n x n board drawn in a frame `boardWidth` px wide. */
export function cellSize(boardWidth, n) {
  const w = Number(boardWidth), k = Number(n);
  if (!Number.isFinite(w) || !Number.isFinite(k) || w <= 0 || k < 1) return 0;
  return (w - 2 * BOARD_FRAME - (k - 1) * CELL_GAP) / k;
}

/**
 * Board width the stacked (phone) layout produces — the CSS `--col` in index.html:
 * min(shell content width, viewport height - safe areas - reserve), never below 256.
 */
export function stackedBoardWidth(viewWidth, viewHeight, insetTop = 0, insetBottom = 0) {
  const shell = Math.min(Number(viewWidth), STACKED_MAX_WIDTH) - 2 * STACKED_GUTTER;
  const byHeight = Number(viewHeight) - insetTop - insetBottom - STACKED_RESERVE;
  return Math.max(256, Math.min(shell, byHeight));
}

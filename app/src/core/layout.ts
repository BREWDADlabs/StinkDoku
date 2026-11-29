// Responsive layout-mode selection and board sizing. Pure, with no DOM access,
// so it is unit-testable and never depends on a device model, user agent or orientation string: the layout is
// chosen from the only reliable input, the viewport's available width and height in CSS pixels.
//   'stacked': tall/narrow, the single-column phone layout.
//   'side':    wide/near-square, the board on one side and the controls in a side panel.
export type LayoutMode = 'stacked' | 'side';

export const SIDE_MIN_WIDTH = 640; // px: below this there is no room for a panel
export const SIDE_MIN_HEIGHT = 420; // px: a side column needs vertical room too
const SIDE_MIN_ASPECT = 0.9; // width / height: roughly landscape or near-square

// Stacked phones keep the fixed single-column layout; at or above this width and height the stacked layout
// grows the board to fill the usable height. The height floor keeps landscape phones out of it.
export const STACKED_FILL_MIN_WIDTH = 700;
export const STACKED_FILL_MIN_HEIGHT = 480;

/** Floor for the board square so it never collapses to an unusably small grid. */
export const MIN_BOARD = 240;

export function layoutMode(width: unknown, height: unknown): LayoutMode {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 'stacked';
  if (w >= SIDE_MIN_WIDTH && h >= SIDE_MIN_HEIGHT && w / h >= SIDE_MIN_ASPECT) return 'side';
  return 'stacked';
}

/** Whether this layout expands the board to fill the available height (side always; stacked only on tablets and desktops). */
export function isFillLayout(mode: LayoutMode, width: unknown, height?: unknown): boolean {
  const w = Number(width);
  const h = Number(height);
  if (mode === 'side') return true;
  if (mode !== 'stacked' || !Number.isFinite(w) || !Number.isFinite(h)) return false;
  return w >= STACKED_FILL_MIN_WIDTH && h >= STACKED_FILL_MIN_HEIGHT;
}

/** Largest square board edge (CSS px) that fits a box: the smaller side, never below `min`. */
export function fitSquare(boxWidth: unknown, boxHeight: unknown, min = MIN_BOARD): number {
  const w = Number(boxWidth);
  const h = Number(boxHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 0;
  return Math.max(min, Math.min(w, h));
}

/** Side layout: width for the board column, the shell's content width minus the panel and the gap. 0 for bad input. */
export function sideBoardWidth(innerWidth: unknown, panelWidth: unknown, gap: unknown): number {
  const v = Number(innerWidth) - Number(panelWidth) - Number(gap);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// ---- Head-to-head on a phone: make room for the opponent bar -------------------------------------------
export const MATCH_FIT_MAX = 28; // the bar's own height plus its gap
export const MIN_MATCH_BOARD = 256;

/** Board width for a match on a stacked (phone) layout, or 0 when nothing needs to change. */
export function matchFitWidth(boardWidth: unknown, overflow: unknown): number {
  const w = Number(boardWidth);
  const over = Number(overflow);
  if (!Number.isFinite(w) || !Number.isFinite(over) || w <= 0 || over <= 0) return 0;
  return Math.max(MIN_MATCH_BOARD, Math.floor(w - Math.min(over, MATCH_FIT_MAX)));
}

// ---- Cell size on big boards (the campaign tops out at 9x9) -------------------------------------------
const BOARD_FRAME = 4; // px, board frame border
const CELL_GAP = 1; // px, grid gap
export const MIN_CELL = 30; // CSS px: the smallest cell accepted on a current phone (9x9 on a 393 pt phone is ~38)
const STACKED_GUTTER = 16; // px each side of the stacked shell
const STACKED_MAX_WIDTH = 500; // px, stacked shell max width
const STACKED_RESERVE = 410; // px of non-board height

/** Side length of one cell for an n x n board drawn in a frame `boardWidth` px wide. */
export function cellSize(boardWidth: unknown, n: unknown): number {
  const w = Number(boardWidth);
  const k = Number(n);
  if (!Number.isFinite(w) || !Number.isFinite(k) || w <= 0 || k < 1) return 0;
  return (w - 2 * BOARD_FRAME - (k - 1) * CELL_GAP) / k;
}

/** Board width the stacked (phone) layout produces: min(shell content width, viewport height - safe areas - reserve), at least 256. */
export function stackedBoardWidth(viewWidth: unknown, viewHeight: unknown, insetTop = 0, insetBottom = 0): number {
  const shell = Math.min(Number(viewWidth), STACKED_MAX_WIDTH) - 2 * STACKED_GUTTER;
  const byHeight = Number(viewHeight) - insetTop - insetBottom - STACKED_RESERVE;
  return Math.max(256, Math.min(shell, byHeight));
}

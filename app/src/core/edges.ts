// Region borders. Each cell draws its own borders: a real border
// on every side that meets another area (so it snaps to pixels with the tile, no seam), plus a small corner
// block where a border turns past the cell. There is never an overlay line.

export interface Edges {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
  /** Corner blocks, drawn where two sides join the same area but the diagonal cell is another area. */
  corners: { tl: boolean; tr: boolean; bl: boolean; br: boolean };
}

export function regionEdges(i: number, n: number, regions: readonly number[]): Edges {
  const r = Math.floor(i / n);
  const c = i % n;
  const g = regions[i];
  const at = (rr: number, cc: number): number => (rr < 0 || cc < 0 || rr >= n || cc >= n ? -1 : (regions[rr * n + cc] as number));
  const top = at(r - 1, c) !== g;
  const bottom = at(r + 1, c) !== g;
  const left = at(r, c - 1) !== g;
  const right = at(r, c + 1) !== g;
  return {
    top,
    right,
    bottom,
    left,
    corners: {
      tl: !top && !left && at(r - 1, c - 1) !== g,
      tr: !top && !right && at(r - 1, c + 1) !== g,
      bl: !bottom && !left && at(r + 1, c - 1) !== g,
      br: !bottom && !right && at(r + 1, c + 1) !== g,
    },
  };
}

/** The CSS border widths for the sides that meet another area, in top right bottom left order. */
export function borderWidths(e: Edges): string {
  const w = (on: boolean): string => (on ? 'var(--region)' : '0px');
  return `${w(e.top)} ${w(e.right)} ${w(e.bottom)} ${w(e.left)}`;
}

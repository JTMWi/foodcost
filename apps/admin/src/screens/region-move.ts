import { GRID_COLUMNS, GRID_ROWS, placeFits, type AnyPlaces, type GridWidth, type Place, type RegionName } from "@foodcost/ui";
import type { SampleWidth } from "./LookSamples.tsx";

/*
 * Moving and resizing a region of a page on the coarse grid (ADR 0050, fourth step, second part), pure: the editor keeps the
 * region being moved as a lifted copy of the width's places and commits it as one change when it is put down. A move or a
 * resize that would leave the grid or land on another region is refused (`placeFits`), never pushed aside (John, 1 Jan).
 */

/** The grid width a sample page's width is drawn at (the TV, which has no template pages, counts as a desk). */
export const gridWidthOf = (width: SampleWidth): GridWidth => (width === "tv" ? "desk" : width);

/** A place moved by whole cells, kept inside the grid (the size stays). */
export function movedPlace(width: GridWidth, p: Place, dCol: number, dRow: number): Place {
  const cols = GRID_COLUMNS[width];
  const col = Math.min(Math.max(1, p.col + dCol), cols - p.span + 1);
  const row = Math.min(Math.max(1, p.row + dRow), GRID_ROWS - p.rows + 1);
  return { ...p, col, row };
}
/** A place grown or shrunk by whole cells from its right and bottom edge, at least one cell, kept inside the grid. */
export function resizedPlace(width: GridWidth, p: Place, dSpan: number, dRows: number): Place {
  const cols = GRID_COLUMNS[width];
  const span = Math.min(Math.max(1, p.span + dSpan), cols - p.col + 1);
  const rows = Math.min(Math.max(1, p.rows + dRows), GRID_ROWS - p.row + 1);
  return { ...p, span, rows };
}
/** A place with its top left corner on a cell (a drop), the size kept and the whole pulled back inside the grid. */
export const placedAt = (width: GridWidth, p: Place, col: number, row: number): Place => movedPlace(width, p, col - p.col, row - p.row);
/** A place whose bottom right corner is on a cell (a resize by pointer), at least one cell. */
export function cornerAt(width: GridWidth, p: Place, col: number, row: number): Place {
  return resizedPlace(width, p, Math.max(1, col - p.col + 1) - p.span, Math.max(1, row - p.row + 1) - p.rows);
}

/** The outcome of trying a place for a region: the new places, or why it cannot be (`small`: under the kind's minimum size for it). */
export type Try = { ok: true; places: AnyPlaces } | { ok: false; other: RegionName | null; small?: true };
export function tryPlace(
  width: GridWidth,
  regions: readonly RegionName[],
  places: AnyPlaces,
  region: RegionName,
  place: Place,
  min?: { span: number; rows: number },
): Try {
  const fit = placeFits(width, regions, places, region, place, min);
  return fit.ok ? { ok: true, places: { ...places, [region]: place } } : fit;
}

/**
 * The cell of a grid under a point of the screen: the column from the point's share of the grid's width, the row from the
 * rows' rendered heights (a grid's computed `grid-template-rows` lists them in px). The grid is drawn shrunk inside the sample
 * (`transform: scale`), so the point is first brought back to the grid's own pixels. Below the last row the next row counts,
 * up to the grid's last; where the browser cannot say the rows (a test), the point is on the first row.
 */
export function cellAt(grid: HTMLElement, width: GridWidth, x: number, y: number): { col: number; row: number } {
  const cols = GRID_COLUMNS[width];
  const rect = grid.getBoundingClientRect();
  const scale = grid.offsetWidth > 0 ? rect.width / grid.offsetWidth : 1;
  const localX = (x - rect.left) / scale;
  const localY = (y - rect.top) / scale;
  const style = typeof getComputedStyle === "function" ? getComputedStyle(grid) : null;
  const gap = parsePx(style?.columnGap) ?? 0;
  const cell = (grid.offsetWidth - gap * (cols - 1)) / cols;
  const col = cell > 0 ? Math.min(cols, Math.max(1, Math.floor(localX / (cell + gap)) + 1)) : 1;
  const tracks = (style?.gridTemplateRows ?? "")
    .split(" ")
    .map(parsePx)
    .filter((n): n is number => n !== null);
  let row = 1;
  let top = 0;
  for (const h of tracks) {
    if (localY < top + h) break;
    top += h;
    row += 1;
  }
  return { col, row: Math.min(GRID_ROWS, row) };
}
const parsePx = (v: string | undefined): number | null => {
  if (!v || !v.endsWith("px")) return null;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

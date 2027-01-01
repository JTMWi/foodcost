import { afterEach, describe, expect, it, vi } from "vitest";
import { cellAt, cornerAt, movedPlace, placedAt, resizedPlace, tryPlace } from "../src/screens/region-move.ts";
import { SLOTS, standardPlaces } from "@foodcost/ui";

/* Moving and resizing a region on the coarse grid (ADR 0050, fourth step, second part), worked out by hand. */
afterEach(() => vi.unstubAllGlobals());

describe("a region on the grid", () => {
  it("moves and resizes by whole cells and never leaves the grid", () => {
    const panel = standardPlaces("desk").sidePanel; // columns 10 to 12, row 2
    expect(movedPlace("desk", panel, -1, 0)).toEqual({ col: 9, span: 3, row: 2, rows: 1 });
    // Pushed past the right edge or the last row, it stops at the edge.
    expect(movedPlace("desk", panel, 5, 9)).toEqual({ col: 10, span: 3, row: 6, rows: 1 });
    expect(movedPlace("desk", panel, -20, -5)).toEqual({ col: 1, span: 3, row: 1, rows: 1 });
    expect(resizedPlace("desk", panel, 1, 2)).toEqual({ col: 10, span: 3, row: 2, rows: 3 });
    expect(resizedPlace("desk", panel, -5, -5)).toEqual({ col: 10, span: 1, row: 2, rows: 1 });
    // A drop puts the top left corner on the cell; the corner handle puts the bottom right corner there, at least one cell.
    expect(placedAt("desk", panel, 4, 3)).toEqual({ col: 4, span: 3, row: 3, rows: 1 });
    expect(placedAt("desk", panel, 12, 1)).toEqual({ col: 10, span: 3, row: 1, rows: 1 });
    expect(cornerAt("desk", panel, 11, 4)).toEqual({ col: 10, span: 2, row: 2, rows: 3 });
    expect(cornerAt("desk", panel, 2, 1)).toEqual({ col: 10, span: 1, row: 2, rows: 1 });
    // On a phone there is one column: a move sideways changes nothing.
    expect(movedPlace("phone", standardPlaces("phone").foot, 1, 0)).toEqual(standardPlaces("phone").foot);
  });

  it("refuses a place on another region or outside, and otherwise answers the new places", () => {
    const places = standardPlaces("desk");
    expect(tryPlace("desk", SLOTS, places, "sidePanel", { col: 9, span: 3, row: 2, rows: 1 })).toEqual({ ok: false, other: "body" });
    expect(tryPlace("desk", SLOTS, places, "sidePanel", { col: 12, span: 3, row: 2, rows: 1 })).toEqual({ ok: false, other: null });
    const moved = tryPlace("desk", SLOTS, places, "sidePanel", { col: 10, span: 3, row: 4, rows: 1 });
    expect(moved).toEqual({ ok: true, places: { ...places, sidePanel: { col: 10, span: 3, row: 4, rows: 1 } } });
  });

  it("finds the cell under a point of a shrunk grid from its width and its rendered rows", () => {
    // A desk grid 832 px wide drawn at half size, rows of 40, 300 and 50 px, a 16 px gap between the columns.
    vi.stubGlobal("getComputedStyle", () => ({ columnGap: "16px", gridTemplateRows: "40px 300px 50px" }));
    const grid = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 416 }), offsetWidth: 832 } as unknown as HTMLElement;
    // (832 - 11 * 16) / 12 = 54.67 px per column: 300 px into the grid (600 unscaled) is the ninth column; 80 px down (160 unscaled) the second row.
    expect(cellAt(grid, "desk", 100 + 300, 50 + 80)).toEqual({ col: 9, row: 2 });
    expect(cellAt(grid, "desk", 100, 50)).toEqual({ col: 1, row: 1 });
    // Past the last row the next one counts, up to the grid's last; past the right edge, the last column.
    expect(cellAt(grid, "desk", 100 + 415, 50 + 300)).toEqual({ col: 12, row: 4 });
    expect(cellAt(grid, "desk", 100 + 415, 50 + 3000)).toEqual({ col: 12, row: 4 });
    // Where the browser says nothing about the rows or the size (a test), the first cell.
    vi.stubGlobal("getComputedStyle", () => ({ columnGap: "", gridTemplateRows: "" }));
    const bare = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 0 }), offsetWidth: 0 } as unknown as HTMLElement;
    expect(cellAt(bare, "desk", 30, 30)).toEqual({ col: 1, row: 1 });
  });
});

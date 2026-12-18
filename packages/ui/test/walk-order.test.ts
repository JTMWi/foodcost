import { describe, expect, it } from "vitest";
import { inWalkOrder, walkOrder } from "../src/walk-order";

/* The walk along the kitchen plan: bands from the top, each walked the other way from the one before. */
const at = (locationId: string | null, x: number, y: number) => ({ locationId, x, y, w: 100, h: 100 });

describe("walk order", () => {
  it("walks the first band left to right, the next right to left, and goes on down", () => {
    const marks = [at("d", 100, 700), at("b", 800, 300), at("a", 100, 50), at("c", 100, 300), at("e", 100, 100), at("f", 500, 750)];
    // Top band: a (y 50) and e (y 100) by x: both at x 100, then ties keep input order (a before e).
    // Second band (y 300): b at x 800 then c at x 100, right to left. Fourth band (y 700): d and f, left to right again would
    // be the fourth band (even index 3 is odd), so right to left: f (500) then d (100).
    expect(walkOrder(marks)).toEqual(["a", "e", "b", "c", "f", "d"]);
  });

  it("ignores marks without a stock location and counts a place once", () => {
    expect(walkOrder([at(null, 0, 0), at("x", 0, 0), at("x", 900, 900)])).toEqual(["x"]);
  });

  it("puts places off the plan after the walked ones, as they were", () => {
    const places = [{ id: "p" }, { id: "q" }, { id: "r" }, { id: "s" }];
    expect(inWalkOrder(places, [at("r", 0, 0), at("q", 500, 0)]).map((p) => p.id)).toEqual(["r", "q", "p", "s"]);
  });
});

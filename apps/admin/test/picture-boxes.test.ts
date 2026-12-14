import { describe, expect, it } from "vitest";
import type { PictureBox } from "@foodcost/ui/picture-menu";
import { keepInside, moved, nextDish, sameBelow, sized, snapped, type Dish } from "../src/picture-boxes.ts";

/* The sums of the picture menu editor, worked out by hand. Places are fractions of the picture. */
const box = (id: string, x: number, y: number, w = 0.1, h = 0.05, itemId = "soup"): PictureBox => ({
  id,
  kind: "price",
  itemId,
  x,
  y,
  w,
  h,
  font: null,
  size: 0.04,
  color: "#111111",
  bold: false,
  align: "right",
  patch: null,
});
const dishes: Dish[] = [
  { id: "soup", category: "Starters", name: "Soup", priceCents: 700, soldOut: false },
  { id: "salad", category: "Starters", name: "Salad", priceCents: 900, soldOut: false },
  { id: "steak", category: "Mains", name: "Steak", priceCents: 2400, soldOut: false },
];

describe("moving and sizing a box", () => {
  it("moves by a share of the picture", () => {
    expect(moved(box("a", 0.2, 0.3), 0.05, -0.1)).toMatchObject({ x: 0.25, y: 0.2 });
  });
  it("stops at the edges: a box 10 % wide goes no further right than 90 %", () => {
    expect(moved(box("a", 0.85, 0.3), 0.2, 0)).toMatchObject({ x: 0.9 });
    expect(moved(box("a", 0.05, 0.02), -0.2, -0.2)).toMatchObject({ x: 0, y: 0 });
  });
  it("grows from its bottom right corner, to the edge at most and to 1 % at least", () => {
    expect(sized(box("a", 0.2, 0.3), 0.15, 0.05)).toMatchObject({ x: 0.2, y: 0.3, w: 0.25, h: 0.1 });
    // From 20 % there is 80 % of room.
    expect(sized(box("a", 0.2, 0.3), 2, 0)).toMatchObject({ w: 0.8 });
    expect(sized(box("a", 0.2, 0.3), -1, -1)).toMatchObject({ w: 0.01, h: 0.01 });
  });
  it("is pulled back inside when a typed number puts it over the edge", () => {
    expect(keepInside({ ...box("a", 0.95, 0.99), w: 0.2 })).toMatchObject({ x: 0.8, y: 0.95, w: 0.2 });
  });
});

describe("snapping", () => {
  const other = box("o", 0.7, 0.2);
  it("pulls a box onto another box's left line when it is within 0.6 %", () => {
    // 0.704 is 0.4 % right of 0.7.
    expect(snapped(box("a", 0.704, 0.5), [other])).toMatchObject({ x: 0.7, y: 0.5 });
  });
  it("lines up right edges of boxes of different widths", () => {
    // The other ends at 0.8; this one, 20 % wide from 0.597, ends at 0.797: pulled 0.3 % to end at 0.8.
    expect(snapped(box("a", 0.597, 0.5, 0.2), [other])).toMatchObject({ x: 0.6 });
  });
  it("lines up top edges, and leaves a box alone that is further away than 0.6 %", () => {
    expect(snapped(box("a", 0.3, 0.203), [other])).toMatchObject({ x: 0.3, y: 0.2 });
    expect(snapped(box("a", 0.3, 0.21), [other])).toMatchObject({ x: 0.3, y: 0.21 });
  });
  it("does not snap to itself", () => {
    expect(snapped(box("o", 0.703, 0.2), [other])).toMatchObject({ x: 0.703 });
  });
});

describe("same again below", () => {
  it("puts the next dish of the category one row down, in the same style", () => {
    const made = sameBelow(box("a", 0.7, 0.2), dishes, "new");
    expect(made).toMatchObject({ id: "new", itemId: "salad", x: 0.7, y: 0.25, w: 0.1, h: 0.05, align: "right" });
  });
  it("says so at the last dish of a category and when there is no room under the box", () => {
    expect(nextDish(dishes, "salad")).toBeNull();
    expect(sameBelow(box("a", 0.7, 0.2, 0.1, 0.05, "salad"), dishes, "new")).toBe("noDish");
    expect(sameBelow(box("a", 0.7, 0.2, 0.1, 0.05, "gone"), dishes, "new")).toBe("noDish");
    // 0.92 + 2 x 0.05 = 1.02: the copy would reach over the bottom edge.
    expect(sameBelow(box("a", 0.7, 0.92), dishes, "new")).toBe("noRoom");
    // 0.9 + 2 x 0.05 = 1: it just fits.
    expect(sameBelow(box("a", 0.7, 0.9), dishes, "new")).toMatchObject({ y: 0.95 });
  });
});

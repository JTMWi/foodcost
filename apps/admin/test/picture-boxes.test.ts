import { describe, expect, it } from "vitest";
import type { PictureBox } from "@foodcost/ui/picture-menu";
import {
  averageUnder,
  columnBelow,
  contrast,
  dishesAfter,
  hardToRead,
  hexOf,
  keepInside,
  moved,
  nextDish,
  pixelAt,
  sameBelow,
  sized,
  snapped,
  guideAt,
  readGuides,
  type Dish,
  type Pixels,
} from "../src/picture-boxes.ts";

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
    // A guide line pulls the same way: a box whose left edge is at 30.4 % lands on a line down at 30 %, its top at 79.7 % on a line across at 80 %.
    expect(snapped(box("a", 0.304, 0.797), [], { down: [0.3], across: [0.8] })).toMatchObject({ x: 0.3, y: 0.8 });
    // Further than 0.6 % away, a line leaves the box alone.
    expect(snapped(box("a", 0.31, 0.5), [], { down: [0.3], across: [] })).toMatchObject({ x: 0.31 });
    // What a browser kept is read with care: only places on the picture survive.
    expect(readGuides('{"down":[0.25,2,"x"],"across":[0.5]}')).toEqual({ down: [0.25], across: [0.5] });
    expect(readGuides("not json")).toEqual({ down: [], across: [] });
    expect(guideAt(1.2)).toBe(1);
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

describe("a whole column", () => {
  const starters: Dish[] = [
    { id: "soup", category: "Starters", name: "Soup", priceCents: 700, soldOut: false },
    { id: "salad", category: "Starters", name: "Salad", priceCents: 900, soldOut: false },
    { id: "pate", category: "Starters", name: "Pate", priceCents: 1100, soldOut: false },
    { id: "steak", category: "Mains", name: "Steak", priceCents: 2400, soldOut: false },
  ];
  const ids = () => {
    let n = 0;
    return () => `n${++n}`;
  };
  it("makes the box again for each next dish, each one row and the space lower: 20 + 5 + 1 = 26 %, then 32 %", () => {
    const made = columnBelow(box("a", 0.7, 0.2), starters, 2, 0.01, ids());
    expect(made.stopped).toBeNull();
    expect(made.boxes.map((b) => [b.id, b.itemId, b.x, b.y])).toEqual([
      ["n1", "salad", 0.7, 0.26],
      ["n2", "pate", 0.7, 0.32],
    ]);
  });
  it("stops at the last dish of the category and says so", () => {
    const made = columnBelow(box("a", 0.7, 0.2), starters, 5, 0, ids());
    expect(made.boxes.map((b) => b.itemId)).toEqual(["salad", "pate"]);
    expect(made.stopped).toBe("noDish");
    expect(dishesAfter(starters, "soup")).toBe(2);
    expect(dishesAfter(starters, "pate")).toBe(0);
    expect(dishesAfter(starters, "nobody")).toBe(0);
  });
  it("stops where the picture ends: from 80 % with rows of 5 % and 3 % between, one more fits (88 to 93 %), a second (96 to 101 %) does not", () => {
    const made = columnBelow(box("a", 0.7, 0.8), starters, 2, 0.03, ids());
    expect(made.boxes.map((b) => b.y)).toEqual([0.88]);
    expect(made.stopped).toBe("noRoom");
  });
});

describe("colours of the picture", () => {
  // Two by two: red, green on top; blue, white below.
  const four: Pixels = { width: 2, height: 2, data: [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255] };
  // Two by one: black, white.
  const two: Pixels = { width: 2, height: 1, data: [0, 0, 0, 255, 255, 255, 255, 255] };
  it("writes a colour as six digits", () => {
    expect(hexOf(180, 71, 42)).toBe("#b4472a");
    expect(hexOf(0, 300, -5)).toBe("#00ff00");
  });
  it("reads the colour at a spot, and the edge itself", () => {
    expect(pixelAt(four, 0.25, 0.25)).toBe("#ff0000");
    expect(pixelAt(four, 0.75, 0.25)).toBe("#00ff00");
    expect(pixelAt(four, 0.25, 0.75)).toBe("#0000ff");
    expect(pixelAt(four, 1, 1)).toBe("#ffffff");
  });
  it("averages what is under a box: half black and half white is mid grey (127.5, written as 80)", () => {
    expect(averageUnder(two, { x: 0, y: 0, w: 1, h: 1 })).toBe("#808080");
    expect(averageUnder(two, { x: 0.5, y: 0, w: 0.5, h: 1 })).toBe("#ffffff");
    expect(averageUnder(two, { x: 0, y: 0, w: 0.5, h: 1 })).toBe("#000000");
  });
  it("gives the contrast ratio: 21 for black on white, 1 for the same colour, 4.48 for #777777 on white", () => {
    expect(contrast("#000000", "#ffffff")).toBe(21);
    expect(contrast("#ffffff", "#000000")).toBe(21);
    expect(contrast("#123456", "#123456")).toBe(1);
    expect(contrast("#777777", "#ffffff")).toBe(4.48);
    expect(contrast("red", "#ffffff")).toBeNull();
  });
  it("calls text hard to read under 3 to 1, on its patch first and else on the picture under it", () => {
    const white = { ...box("a", 0.5, 0, 0.5, 1), color: "#ffffff" };
    expect(hardToRead(white, two)).toBe(true);
    expect(hardToRead({ ...white, x: 0 }, two)).toBe(false);
    // A dark patch behind it makes it readable wherever it is.
    expect(hardToRead({ ...white, patch: "#000000" }, two)).toBe(false);
    expect(hardToRead({ ...white, x: 0, patch: "#eeeeee" }, two)).toBe(true);
    // Nothing known about the picture: no warning.
    expect(hardToRead(white, null)).toBe(false);
  });
});

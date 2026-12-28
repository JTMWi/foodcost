import { describe, expect, it } from "vitest";
import { cleanLayout, layoutFile, readLayoutFile, type BuiltMenu } from "../src/index.ts";

/* A picture menu's layout as a file: what goes in, and how its boxes find their dishes again when it is loaded. */
const box = (id: string, itemId: string, extra: object = {}) => ({
  id,
  kind: "price",
  itemId,
  x: 0.6,
  y: 0.3,
  w: 0.12,
  h: 0.05,
  size: 0.04,
  color: "#ffffff",
  ...extra,
});
const menu = (boxes: object[]): BuiltMenu => ({
  id: "m1",
  name: "Board",
  channel: "dine_in",
  categories: [],
  look: {} as BuiltMenu["look"],
  kind: "picture",
  picture: { imageId: "img1", width: 1920, height: 1080 },
  layout: cleanLayout({ price: "short", boxes }),
  canPutBack: false,
  dishIds: null,
});

describe("a layout file", () => {
  it("holds the boxes, how the menu is shown and the name of each dish a box names: no picture, no price", () => {
    const file = layoutFile(
      menu([box("b1", "soup"), box("b2", "steak"), box("b3", "", { kind: "note", text: "Hello" }), box("b4", "old")]),
      new Map([
        ["soup", "Soup"],
        ["steak", "Steak"],
        ["other", "Not on this menu"],
      ]),
    );
    expect(Object.keys(file).sort()).toEqual(["dishes", "foodcostLayout", "layout", "name", "picture"]);
    expect(file).toMatchObject({ foodcostLayout: 1, name: "Board", picture: { width: 1920, height: 1080 } });
    expect(file.layout.price).toBe("short");
    expect(file.layout.boxes.map((b) => b.id)).toEqual(["b1", "b2", "b3", "b4"]);
    // Only dishes a box names, and only those that still have a name here.
    expect(file.dishes).toEqual({ soup: "Soup", steak: "Steak" });
    expect(JSON.stringify(file)).not.toMatch(/img1|priceCents/);
  });

  it("is read back in the same business box for box", () => {
    const file = layoutFile(menu([box("b1", "soup"), box("b2", "", { kind: "note", text: "Hello" })]), new Map([["soup", "Soup"]]));
    const read = readLayoutFile(JSON.parse(JSON.stringify(file)), [{ id: "soup", name: "Soup" }]);
    expect(read).toMatchObject({ byName: 0, dropped: 0 });
    expect(read.layout).toEqual(file.layout);
  });

  it("finds a dish by its name in another business, leaves out a box whose dish is not there or is there twice, and counts both", () => {
    const file = layoutFile(
      menu([box("b1", "soup"), box("b2", "steak"), box("b3", "stew"), box("b4", "pie"), box("b5", "", { kind: "note", text: "Hi" })]),
      new Map([
        ["soup", "Tomato Soup"],
        ["steak", "Steak"],
        ["stew", "Stew"],
        ["pie", "Pie"],
      ]),
    );
    const read = readLayoutFile(file, [
      { id: "x1", name: " tomato soup" },
      { id: "x2", name: "Stew" },
      { id: "x3", name: "stew" },
      { id: "pie", name: "Renamed since" },
    ]);
    // b1 by name (letters' case and spaces around do not matter), b4 by id, b5 is a note; b2 has no such dish and b3 has two.
    expect(read.layout.boxes.map((b) => [b.id, b.itemId])).toEqual([
      ["b1", "x1"],
      ["b4", "pie"],
      ["b5", ""],
    ]);
    expect(read.byName).toBe(1);
    expect(read.dropped).toBe(2);
  });

  it("refuses a file that is not a layout, one from a newer version, and a layout with a value that would be refused on a save", () => {
    expect(() => readLayoutFile({ boxes: [] }, [])).toThrow("not a layout saved from a picture menu");
    expect(() => readLayoutFile("hello", [])).toThrow("not a layout saved from a picture menu");
    expect(() => readLayoutFile({ foodcostLayout: 2, layout: {} }, [])).toThrow("newer version");
    expect(() =>
      readLayoutFile({ foodcostLayout: 1, layout: { boxes: [box("b1", "soup", { x: 0.95 })] } }, [{ id: "soup", name: "Soup" }]),
    ).toThrow("over the edge");
    // An empty layout is a layout.
    expect(readLayoutFile({ foodcostLayout: 1 }, []).layout.boxes).toEqual([]);
  });
});

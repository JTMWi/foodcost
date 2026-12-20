import { describe, expect, it } from "vitest";
import { cleanLook, contrast, DEFAULT_LOOK, MIN_CONTRAST, PAPER, readLook } from "../src/look.ts";
import { FALLBACK, FONT_MOODS, FONTS, fontById } from "../src/fonts.ts";

/* How a built menu may look (ADR 0029, phase 6): choices from fixed lists, and a colour that can't be read is refused. */
describe("a menu's look", () => {
  it("starts as a light list with no brand colour, and keeps what it is not told to change", () => {
    expect(cleanLook({})).toEqual(DEFAULT_LOOK);
    const dark = cleanLook({ theme: "dark", style: "board", textSize: 3, title: "  Dinner  " });
    expect(dark).toMatchObject({ theme: "dark", style: "board", textSize: 3, title: "Dinner" });
    expect(cleanLook({ showPrices: false }, dark)).toMatchObject({ theme: "dark", style: "board", showPrices: false });
  });

  it("refuses a style, theme, size or title that isn't on offer, naming the field", () => {
    expect(() => cleanLook({ style: "poster" })).toThrow(/List, Cards or Board/);
    expect(() => cleanLook({ theme: "pink" })).toThrow(/light, dark or high contrast/);
    expect(() => cleanLook({ textSize: 4 })).toThrow(/text size/);
    expect(() => cleanLook({ title: "x".repeat(61) })).toThrow(/60 characters/);
    try {
      cleanLook({ style: "poster" });
    } catch (e) {
      expect(e).toMatchObject({ field: "style" });
    }
  });

  it("refuses a font that is not spelled like one, and takes one that is", () => {
    expect(cleanLook({ headingFont: "lora", bodyFont: "inter" })).toMatchObject({ headingFont: "lora", bodyFont: "inter" });
    expect(() => cleanLook({ headingFont: "Comic Sans MS" })).toThrow(/from the list/);
    expect(() => cleanLook({ bodyFont: "../../etc/passwd" })).toThrow(/from the list/);
    expect(cleanLook({ headingFont: "" }, cleanLook({ headingFont: "lora" })).headingFont).toBeNull();
  });

  it("works out contrast as WCAG does", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 1);
  });

  it("accepts a brand colour that can be read on the theme and refuses one that can't, saying what to do", () => {
    expect(cleanLook({ brand: "#B4472A" }).brand).toBe("#b4472a");
    expect(() => cleanLook({ brand: "#f5e9a0" })).toThrow(/hard to read on the white background.*darker/);
    expect(() => cleanLook({ theme: "dark", brand: "#1a1a40" })).toThrow(/hard to read on the dark background.*lighter/);
    expect(() => cleanLook({ theme: "contrast", brand: "#333333" })).toThrow(/black background/);
    expect(cleanLook({ theme: "contrast", brand: "#ffff00" }).brand).toBe("#ffff00");
    expect(() => cleanLook({ brand: "red" })).toThrow(/six digits/);
    // The # is optional.
    expect(cleanLook({ brand: "B4472A" }).brand).toBe("#b4472a");
    // Changing the theme re-checks the colour that was already there.
    const light = cleanLook({ brand: "#b4472a" });
    expect(() => cleanLook({ theme: "dark" }, light)).toThrow(/dark background/);
  });

  it("holds every theme's own text colours to the same bar", () => {
    for (const [name, p] of Object.entries(PAPER)) {
      expect(contrast(p.ink, p.paper), `${name} ink`).toBeGreaterThanOrEqual(MIN_CONTRAST);
      expect(contrast(p.muted, p.paper), `${name} muted`).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });

  it("shows one price unless price columns are chosen, keeps them in one order, and heads them with words or icons", () => {
    expect(DEFAULT_LOOK).toMatchObject({ priceColumns: [], priceHeaders: "words" });
    // A look saved before there were columns reads back with none.
    expect(readLook(JSON.stringify({ style: "board" }))).toMatchObject({ style: "board", priceColumns: [], priceHeaders: "words" });
    const three = cleanLook({ priceColumns: ["delivery", "dine_in", "delivery", "takeaway"], priceHeaders: "icons" });
    expect(three.priceColumns).toEqual(["dine_in", "takeaway", "delivery"]);
    expect(three.priceHeaders).toBe("icons");
    // Not told to change: kept.
    expect(cleanLook({ theme: "dark" }, three)).toMatchObject({ priceColumns: ["dine_in", "takeaway", "delivery"], priceHeaders: "icons" });
    expect(cleanLook({ priceColumns: [] }, three).priceColumns).toEqual([]);
    for (const [input, field] of [
      [{ priceColumns: ["drive-through"] }, "priceColumns"],
      [{ priceColumns: "takeaway" }, "priceColumns"],
      [{ priceHeaders: "emoji" }, "priceHeaders"],
    ] as const) {
      let caught: unknown;
      try {
        cleanLook(input);
      } catch (e) {
        caught = e;
      }
      expect((caught as { field?: string }).field).toBe(field);
    }
  });

  it("reads a saved look back, and falls back to the default for one that no longer passes", () => {
    expect(readLook(JSON.stringify(cleanLook({ style: "cards" }))).style).toBe("cards");
    expect(readLook("not json")).toEqual(DEFAULT_LOOK);
    expect(readLook(JSON.stringify({ brand: "#fffff0" }))).toEqual(DEFAULT_LOOK);
  });
});

describe("the list of fonts", () => {
  it("has 30 to 40 families, each once, in the seven moods, with a fallback for each mood", () => {
    expect(FONTS.length).toBeGreaterThanOrEqual(30);
    expect(FONTS.length).toBeLessThanOrEqual(40);
    expect(new Set(FONTS.map((f) => f.id)).size).toBe(FONTS.length);
    expect(new Set(FONTS.map((f) => f.name)).size).toBe(FONTS.length);
    for (const mood of FONT_MOODS) {
      expect(FONTS.filter((f) => f.mood === mood).length, mood).toBeGreaterThanOrEqual(3);
      expect(FALLBACK[mood]).toBeTruthy();
    }
    expect(fontById("lora")?.name).toBe("Lora");
    expect(fontById("papyrus")).toBeUndefined();
  });
});

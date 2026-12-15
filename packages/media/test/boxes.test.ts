import { describe, expect, it } from "vitest";
import { BOXES_MAX, cleanBox, cleanLayout, EMPTY_LAYOUT, pictureSize, readLayout, type Box } from "../src/index.ts";

/* The boxes of a picture menu and the size of its artwork: what is kept, what is refused and with which words. */
const box = (extra: Partial<Record<keyof Box, unknown>> = {}) => ({
  id: "b1",
  kind: "price",
  itemId: "soup",
  x: 0.62,
  y: 0.31,
  w: 0.12,
  h: 0.05,
  font: "lora",
  size: 0.04,
  color: "#FFFFFF",
  bold: true,
  align: "right",
  patch: null,
  ...extra,
});

describe("a box", () => {
  it("is kept as fractions of the picture, to four decimals, with its colour in small letters", () => {
    expect(cleanBox(box({ x: 0.123456, color: " #B4472A " }), 1)).toEqual({
      id: "b1",
      kind: "price",
      itemId: "soup",
      text: "",
      channel: null,
      icon: false,
      x: 0.1235,
      y: 0.31,
      w: 0.12,
      h: 0.05,
      font: "lora",
      size: 0.04,
      color: "#b4472a",
      bold: true,
      align: "right",
      patch: null,
    });
  });

  it("may touch the edge of the picture but not reach over it", () => {
    // 0.88 + 0.12 = 1.00: the right edge exactly.
    expect(cleanBox(box({ x: 0.88 }), 1).x).toBe(0.88);
    // 0.9 + 0.12 = 1.02: over it.
    expect(() => cleanBox(box({ x: 0.9 }), 3)).toThrow("Box 3 reaches over the edge of the picture");
    expect(() => cleanBox(box({ y: 0.96 }), 1)).toThrow("over the edge");
  });

  it("refuses a font that is not spelled like one, a colour that is not six digits, a kind it does not know and pixels", () => {
    expect(() => cleanBox(box({ font: "Papyrus!" }), 2)).toThrow("Box 2: choose a font from the list");
    // A font a business added by name has an id of the same shape; whether the business has it is asked where the menu is saved.
    expect(cleanBox(box({ font: "josefin-sans" }), 2).font).toBe("josefin-sans");
    expect(() => cleanBox(box({ color: "red" }), 1)).toThrow("six digits");
    expect(() => cleanBox(box({ patch: "url(x)" }), 1)).toThrow("six digits");
    expect(() => cleanBox(box({ kind: "html" }), 1)).toThrow("choose price, name, sold-out mark, description, allergens, note or header");
    expect(() => cleanBox(box({ x: 640 }), 1)).toThrow("between 0 and 100 percent");
    expect(() => cleanBox(box({ w: "12%" }), 1)).toThrow("has to be a number");
    expect(() => cleanBox(box({ size: 0.9 }), 1)).toThrow("between 1 and 50 percent");
    expect(() => cleanBox(box({ itemId: "" }), 1)).toThrow("choose a dish");
    expect(() => cleanBox(box({ align: "justify" }), 1)).toThrow("left, centre or right");
  });

  it("takes a description and allergens of a dish, and a note of the owner's own words that names no dish", () => {
    expect(cleanBox(box({ kind: "description" }), 1)).toMatchObject({ kind: "description", itemId: "soup", text: "" });
    expect(cleanBox(box({ kind: "allergens", text: "ignored" }), 1)).toMatchObject({ kind: "allergens", text: "" });
    // A note keeps its words as one line and lets go of any dish.
    expect(cleanBox(box({ kind: "note", text: "  Soup of\n the day  " }), 1)).toMatchObject({
      kind: "note",
      itemId: "",
      text: "Soup of the day",
    });
    expect(() => cleanBox(box({ kind: "note", text: "   " }), 2)).toThrow("Box 2: type the words of the note");
    expect(() => cleanBox(box({ kind: "note" }), 1)).toThrow("type the words of the note");
    expect(cleanBox(box({ kind: "note", text: "x".repeat(200) }), 1).text).toHaveLength(200);
    expect(() => cleanBox(box({ kind: "note", text: "x".repeat(201) }), 1)).toThrow("at most 200 characters");
    // A note is nobody's dish, so the check for the business's own dishes leaves it alone.
    expect(cleanLayout({ boxes: [box({ kind: "note", text: "Hello" })] }, EMPTY_LAYOUT, new Set(["soup"])).boxes).toHaveLength(1);
  });

  it("has a plain font, left text and no patch when none is said", () => {
    expect(cleanBox(box({ font: "", align: undefined, patch: "", bold: undefined }), 1)).toMatchObject({
      font: null,
      align: "left",
      patch: null,
      bold: false,
    });
  });
});

describe("a kind of price of its own", () => {
  it("is kept on a price box, is one of the three, and is dropped from a box that shows no price", () => {
    expect(cleanBox(box({ channel: "takeaway" }), 1)).toMatchObject({ kind: "price", itemId: "soup", channel: "takeaway", icon: false });
    // Nothing chosen: the menu's own.
    expect(cleanBox(box({ channel: "" }), 1).channel).toBeNull();
    expect(() => cleanBox(box({ channel: "drive-through" }), 2)).toThrow("Box 2: choose dine in, takeaway or delivery");
    expect(cleanBox(box({ kind: "name", channel: "delivery", icon: true }), 1)).toMatchObject({ channel: null, icon: false });
    // Only a header can be an icon.
    expect(cleanBox(box({ channel: "delivery", icon: true }), 1).icon).toBe(false);
  });

  it("has a header that names no dish: the word, or an icon", () => {
    expect(cleanBox(box({ kind: "channel", itemId: "soup", channel: "delivery", icon: true }), 1)).toMatchObject({
      kind: "channel",
      itemId: "",
      text: "",
      channel: "delivery",
      icon: true,
    });
    expect(cleanBox(box({ kind: "channel", itemId: "" }), 1)).toMatchObject({ channel: null, icon: false });
    // The dishes of the business are checked for every box but a header and a note.
    const mine = new Set(["soup"]);
    const layout = cleanLayout({ boxes: [box(), box({ id: "h1", kind: "channel", itemId: "", channel: "takeaway" })] }, EMPTY_LAYOUT, mine);
    expect(layout.boxes.map((b) => `${b.kind}:${b.itemId}:${b.channel}`)).toEqual(["price:soup:null", "channel::takeaway"]);
  });
});

describe("a layout", () => {
  it("starts with black bars, the words for a sold-out price and no boxes", () => {
    expect(cleanLayout({})).toEqual(EMPTY_LAYOUT);
    expect(EMPTY_LAYOUT).toEqual({ bars: "#000000", soldOut: "words", price: "symbol", boxes: [] });
  });

  it("writes prices with the currency sign until the menu says otherwise, and refuses a way of writing it does not know", () => {
    expect(cleanLayout({ price: "short" }).price).toBe("short");
    expect(cleanLayout({ bars: "#fafafa" }, cleanLayout({ price: "plain" })).price).toBe("plain");
    expect(() => cleanLayout({ price: "words" })).toThrow("how prices are written");
    // A row saved before the setting was there, and one with a value nobody knows, both read as the currency sign.
    expect(readLayout(JSON.stringify({ boxes: [] })).price).toBe("symbol");
    expect(readLayout(JSON.stringify({ price: "x" })).price).toBe("symbol");
    expect(readLayout(JSON.stringify({ price: "short" })).price).toBe("short");
  });

  it("keeps what is not sent, so the bars can change without sending the boxes again", () => {
    const before = cleanLayout({ boxes: [box()], soldOut: "nothing" });
    const after = cleanLayout({ bars: "#fafafa" }, before);
    expect(after.boxes).toHaveLength(1);
    expect(after.soldOut).toBe("nothing");
    expect(after.bars).toBe("#fafafa");
  });

  it("refuses the same box twice, more boxes than the limit and a dish that is not the business's", () => {
    expect(() => cleanLayout({ boxes: [box(), box()] })).toThrow("Box 2 is there twice");
    const many = Array.from({ length: BOXES_MAX + 1 }, (_, i) => box({ id: `b${i}` }));
    expect(() => cleanLayout({ boxes: many })).toThrow(`at most ${BOXES_MAX} boxes`);
    expect(cleanLayout({ boxes: many.slice(0, BOXES_MAX) }).boxes).toHaveLength(BOXES_MAX);
    expect(() => cleanLayout({ boxes: [box({ itemId: "theirs" })] }, EMPTY_LAYOUT, new Set(["soup"]))).toThrow(
      "Box 1 names a dish that isn't yours any more",
    );
    expect(cleanLayout({ boxes: [box()] }, EMPTY_LAYOUT, new Set(["soup"])).boxes).toHaveLength(1);
    expect(() => cleanLayout({ soldOut: "strike" })).toThrow("the words, or nothing");
    expect(() => cleanLayout({ boxes: "all" })).toThrow("have to be a list");
    expect(() => cleanLayout("boxes")).toThrow("have to be a list");
  });

  it("reads a saved row back without the box that no longer passes, and never throws", () => {
    const saved = JSON.stringify({
      bars: "#112233",
      soldOut: "nothing",
      boxes: [box(), box({ id: "b2", font: "Not a font" }), box({ id: "b3", y: 0.5 })],
    });
    const read = readLayout(saved);
    expect(read.boxes.map((b) => b.id)).toEqual(["b1", "b3"]);
    expect(read.bars).toBe("#112233");
    expect(read.soldOut).toBe("nothing");
    expect(readLayout("not json")).toEqual(EMPTY_LAYOUT);
    expect(readLayout("[]")).toEqual(EMPTY_LAYOUT);
    expect(readLayout('{"bars":"javascript:1","boxes":7}')).toEqual(EMPTY_LAYOUT);
  });
});

describe("the size of a picture", () => {
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0));

  it("reads a PNG's width and height from its header", () => {
    const png = new Uint8Array([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      0,
      0,
      0,
      13,
      ...text("IHDR"),
      ...u32(1920),
      ...u32(1080),
      8,
      2,
      0,
      0,
      0,
    ]);
    expect(pictureSize(png, "image/png")).toEqual({ width: 1920, height: 1080 });
    expect(pictureSize(png.subarray(0, 20), "image/png")).toBeNull();
  });

  it("reads a JPEG's size from its frame header, past the blocks before it", () => {
    // Start, an APP0 block of 16 bytes, then a baseline frame: 8 bits, height 2160, width 3840.
    const jpg = new Uint8Array([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0,
      16,
      ...text("JFIF"),
      0,
      1,
      1,
      0,
      0,
      1,
      0,
      1,
      0,
      0,
      0xff,
      0xc0,
      0,
      17,
      8,
      0x08,
      0x70,
      0x0f,
      0x00,
      3,
      1,
      0x22,
      0,
      2,
      0x11,
      1,
      3,
      0x11,
      1,
    ]);
    expect(pictureSize(jpg, "image/jpeg")).toEqual({ width: 3840, height: 2160 });
    expect(pictureSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(40).fill(1)]), "image/jpeg")).toBeNull();
  });

  it("reads a WebP with an extended header: one less than each side, in three bytes", () => {
    // 1079 = 0x437 wide minus one, 1919 = 0x77F high minus one: a picture standing up, 1080 by 1920.
    const webp = new Uint8Array([
      ...text("RIFF"),
      0,
      0,
      0,
      0,
      ...text("WEBP"),
      ...text("VP8X"),
      10,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0x37,
      0x04,
      0,
      0x7f,
      0x07,
      0,
    ]);
    expect(pictureSize(webp, "image/webp")).toEqual({ width: 1080, height: 1920 });
  });

  it("says nothing for a file that is not a picture", () => {
    expect(pictureSize(new Uint8Array(40), "application/pdf")).toBeNull();
  });
});

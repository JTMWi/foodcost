import { InputError } from "@foodcost/db";
import { fontShaped } from "./fonts.ts";

/**
 * The boxes of a picture menu (ADR 0029, amendment "picture with data boxes"): where on the owner's artwork a live price, a dish's name
 * or a sold-out mark is drawn, and how. A place is a fraction of the picture (0 = left or top edge, 1 = right or bottom edge) and a text
 * size is a fraction of the picture's height, never pixels, so one layout is right on a small preview, a full HD TV and a 4K TV.
 * Pure: no database. Nothing here is free text that reaches a page as anything but text.
 */
export const BOX_KINDS = ["price", "name", "soldout", "description", "allergens", "note", "channel"] as const;
/** The kinds of price a dish has. A price box may name one; a `channel` box is the header of such a column (the word, or an icon). */
export const BOX_CHANNELS = ["dine_in", "takeaway", "delivery"] as const;
export type BoxChannel = (typeof BOX_CHANNELS)[number];
/** Kinds that belong to no dish. */
export const noDish = (kind: string): boolean => kind === "note" || kind === "channel";
/** A note is the owner's own words and names no dish; every other kind shows something of its dish. */
export const NOTE_MAX = 200;
export type BoxKind = (typeof BOX_KINDS)[number];
export const BOX_ALIGN = ["left", "center", "right"] as const;
export type BoxAlign = (typeof BOX_ALIGN)[number];
export const SOLD_OUT_SHOWS = ["words", "nothing"] as const;
export type SoldOutShows = (typeof SOLD_OUT_SHOWS)[number];

/** How a price is written (decision P6): with the currency sign, the number alone, or the number alone and whole amounts without cents. */
export const PRICE_FORMATS = ["symbol", "plain", "short"] as const;
export type PriceFormat = (typeof PRICE_FORMATS)[number];

export const BOXES_MAX = 150;
/** The smallest box and the smallest and largest text, as fractions. */
export const BOX_MIN = 0.01;
export const TEXT_MIN = 0.01;
export const TEXT_MAX = 0.5;

export interface Box {
  id: string;
  kind: BoxKind;
  /** The dish (a menu item's id); empty for a note. */
  itemId: string;
  /** The words of a note; empty for every other kind. */
  text: string;
  /** Which kind of price a price box or a header shows; null = the menu's own. Null for every other kind. */
  channel: BoxChannel | null;
  /** A header drawn as its icon (a set table, a bag, a scooter) instead of the word. False for every other kind. */
  icon: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  /** A font from the list, or null for the page's own. */
  font: string | null;
  /** Text height as a fraction of the picture's height. */
  size: number;
  /** #rrggbb */
  color: string;
  bold: boolean;
  align: BoxAlign;
  /** A colour behind the text that covers what is printed in the artwork, or null for none. */
  patch: string | null;
}
export interface Layout {
  /** The colour of the bars when the screen has another shape than the picture. */
  bars: string;
  /** What the price box of a sold-out dish shows (decision P4): the words "Sold out", or nothing. */
  soldOut: SoldOutShows;
  /** How every price on this menu is written. */
  price: PriceFormat;
  boxes: Box[];
}
export const EMPTY_LAYOUT: Layout = { bars: "#000000", soldOut: "words", price: "symbol", boxes: [] };

const COLOUR = /^#[0-9a-f]{6}$/;
const round = (n: number) => Math.round(n * 10000) / 10000;

function colour(v: unknown, field: string, what: string): string {
  let raw = String(v ?? "")
    .trim()
    .toLowerCase();
  if (/^[0-9a-f]{6}$/.test(raw)) raw = "#" + raw;
  if (!COLOUR.test(raw))
    throw new InputError(`${what}: give the colour as six digits, like #b4472a.`, field, {
      key: "{{what}}: give the colour as six digits, like #b4472a.",
      values: { what },
    });
  return raw;
}
function fraction(v: unknown, min: number, max: number, field: string, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new InputError(`${what} has to be a number.`, field, { key: "{{what}} has to be a number.", values: { what } });
  if (v < min || v > max)
    throw new InputError(`${what} has to be between ${min * 100} and ${max * 100} percent.`, field, {
      key: "{{what}} has to be between {{v1}} and {{v2}} percent.",
      values: { what, v1: min * 100, v2: max * 100 },
    });
  return round(v);
}

/** One box, checked and tidied. `n` is its place in the list, for the message. A box may not reach over the edge of the picture. */
export function cleanBox(input: unknown, n: number): Box {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const where = `Box ${n}`;
  const id = typeof o.id === "string" ? o.id.trim() : "";
  if (!id || id.length > 64)
    throw new InputError(`${where} has no id. Remove it and add it again.`, "boxes", {
      key: "{{where}} has no id. Remove it and add it again.",
      values: { where },
    });
  const kind = BOX_KINDS.find((k) => k === o.kind);
  if (!kind)
    throw new InputError(`${where}: choose price, name, sold-out mark, description, allergens, note or header.`, "boxes", {
      key: "{{where}}: choose price, name, sold-out mark, description, allergens, note or header.",
      values: { where },
    });
  let itemId = typeof o.itemId === "string" ? o.itemId.trim() : "";
  let text = "";
  if (kind === "note") {
    itemId = "";
    // One line of plain words: line breaks and tabs become spaces. It reaches a page only as text.
    text = (typeof o.text === "string" ? o.text : "").replace(/\s+/g, " ").trim();
    if (!text)
      throw new InputError(`${where}: type the words of the note, or remove the box.`, "boxes", {
        key: "{{where}}: type the words of the note, or remove the box.",
        values: { where },
      });
    if (text.length > NOTE_MAX)
      throw new InputError(`${where}: a note has at most ${NOTE_MAX} characters.`, "boxes", {
        key: "{{where}}: a note has at most {{NOTE_MAX}} characters.",
        values: { where, NOTE_MAX },
      });
  } else if (kind === "channel") itemId = "";
  else if (!itemId || itemId.length > 64)
    throw new InputError(`${where}: choose a dish.`, "boxes", { key: "{{where}}: choose a dish.", values: { where } });
  let channel: BoxChannel | null = null;
  if ((kind === "price" || kind === "channel") && o.channel != null && o.channel !== "") {
    const named = BOX_CHANNELS.find((c) => c === o.channel);
    if (!named)
      throw new InputError(`${where}: choose dine in, takeaway or delivery.`, "boxes", {
        key: "{{where}}: choose dine in, takeaway or delivery.",
        values: { where },
      });
    channel = named;
  }
  const w = fraction(o.w, BOX_MIN, 1, "boxes", `${where}: the width`);
  const h = fraction(o.h, BOX_MIN, 1, "boxes", `${where}: the height`);
  const x = fraction(o.x, 0, 1, "boxes", `${where}: the place from the left`);
  const y = fraction(o.y, 0, 1, "boxes", `${where}: the place from the top`);
  if (x + w > 1.0001 || y + h > 1.0001)
    throw new InputError(`${where} reaches over the edge of the picture. Move it or make it smaller.`, "boxes", {
      key: "{{where}} reaches over the edge of the picture. Move it or make it smaller.",
      values: { where },
    });
  let font: string | null = null;
  if (o.font != null && o.font !== "") {
    if (!fontShaped(o.font))
      throw new InputError(`${where}: choose a font from the list. Other fonts can't be used.`, "boxes", {
        key: "{{where}}: choose a font from the list. Other fonts can't be used.",
        values: { where },
      });
    font = String(o.font);
  }
  const align = o.align == null ? "left" : BOX_ALIGN.find((a) => a === o.align);
  if (!align)
    throw new InputError(`${where}: choose left, centre or right.`, "boxes", {
      key: "{{where}}: choose left, centre or right.",
      values: { where },
    });
  return {
    id,
    kind,
    itemId,
    text,
    channel,
    icon: kind === "channel" && (o.icon === true || o.icon === 1),
    x,
    y,
    w,
    h,
    font,
    size: fraction(o.size, TEXT_MIN, TEXT_MAX, "boxes", `${where}: the text size`),
    color: colour(o.color, "boxes", `${where}, text colour`),
    bold: o.bold === true || o.bold === 1,
    align,
    patch: o.patch == null || o.patch === "" ? null : colour(o.patch, "boxes", `${where}, patch colour`),
  };
}

/** Checks and tidies a layout. With `itemIds`, a box that names a dish this business does not have is refused. */
export function cleanLayout(input: unknown, before: Layout = EMPTY_LAYOUT, itemIds?: ReadonlySet<string>): Layout {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InputError("The boxes have to be a list.", "boxes");
  const o = input as Record<string, unknown>;
  const bars = "bars" in o ? colour(o.bars, "bars", "The bars") : before.bars;
  const soldOut = "soldOut" in o ? SOLD_OUT_SHOWS.find((s) => s === o.soldOut) : before.soldOut;
  if (!soldOut) throw new InputError("Choose what a sold-out price shows: the words, or nothing.", "soldOut");
  const price = "price" in o ? PRICE_FORMATS.find((f) => f === o.price) : before.price;
  if (!price) throw new InputError("Choose how prices are written: with the currency sign, without it, or short.", "price");
  let boxes = before.boxes;
  if ("boxes" in o) {
    if (!Array.isArray(o.boxes)) throw new InputError("The boxes have to be a list.", "boxes");
    if (o.boxes.length > BOXES_MAX)
      throw new InputError(`A picture menu has at most ${BOXES_MAX} boxes. Remove some first.`, "boxes", {
        key: "A picture menu has at most {{BOXES_MAX}} boxes. Remove some first.",
        values: { BOXES_MAX },
      });
    boxes = o.boxes.map((b, i) => cleanBox(b, i + 1));
    const seen = new Set<string>();
    for (const [i, b] of boxes.entries()) {
      if (seen.has(b.id))
        throw new InputError(`Box ${i + 1} is there twice. Remove one of the two.`, "boxes", {
          key: "Box {{v1}} is there twice. Remove one of the two.",
          values: { v1: i + 1 },
        });
      seen.add(b.id);
      if (itemIds && !noDish(b.kind) && !itemIds.has(b.itemId))
        throw new InputError(
          `Box ${i + 1} names a dish that isn't yours any more. Choose another dish for it, or remove the box.`,
          "boxes",
          {
            key: "Box {{v1}} names a dish that isn't yours any more. Choose another dish for it, or remove the box.",
            values: { v1: i + 1 },
          },
        );
    }
  }
  return { bars, soldOut, price, boxes };
}

/** A saved layout as read back: a box that no longer passes is left out, so an old row never blanks a screen. */
export function readLayout(text: string): Layout {
  let o: Record<string, unknown>;
  try {
    const v = JSON.parse(text) as unknown;
    o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return EMPTY_LAYOUT;
  }
  const boxes: Box[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of (Array.isArray(o.boxes) ? o.boxes.slice(0, BOXES_MAX) : []).entries()) {
    try {
      const box = cleanBox(raw, i + 1);
      if (!seen.has(box.id)) boxes.push(box);
      seen.add(box.id);
    } catch {
      /* left out */
    }
  }
  const bars = typeof o.bars === "string" && COLOUR.test(o.bars) ? o.bars : EMPTY_LAYOUT.bars;
  return {
    bars,
    soldOut: SOLD_OUT_SHOWS.find((s) => s === o.soldOut) ?? EMPTY_LAYOUT.soldOut,
    price: PRICE_FORMATS.find((f) => f === o.price) ?? EMPTY_LAYOUT.price,
    boxes,
  };
}

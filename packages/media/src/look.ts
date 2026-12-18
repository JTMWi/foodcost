import { InputError } from "@foodcost/db";
import { BOX_CHANNELS, type BoxChannel } from "./boxes.ts";
import { fontShaped } from "./fonts.ts";

/**
 * How a built menu looks (ADR 0029, phase 6): a style, a colour theme, one brand colour and two fonts from the fixed list. The owner
 * chooses; nothing is free-form, so a menu cannot be made unreadable: a brand colour that cannot be read on the theme's background
 * is refused with a message that says what to do. Pure: no database.
 */
export const STYLES = ["list", "cards", "board"] as const;
export type MenuStyle = (typeof STYLES)[number];
export const THEMES = ["light", "dark", "contrast"] as const;
export type MenuTheme = (typeof THEMES)[number];

/** The page colours of each theme (the same three modes as the app's own themes). */
export const PAPER: Record<MenuTheme, { paper: string; ink: string; muted: string }> = {
  light: { paper: "#ffffff", ink: "#1b1b1b", muted: "#52525b" },
  dark: { paper: "#15120f", ink: "#f4efe8", muted: "#b9b1a6" },
  contrast: { paper: "#000000", ink: "#ffffff", muted: "#ffffff" },
};
/** WCAG AA for normal text; headings are big, but menus are read from a distance, so the same bar holds. */
export const MIN_CONTRAST = 4.5;

export interface MenuLook {
  style: MenuStyle;
  theme: MenuTheme;
  /** #rrggbb for headings and accents, or null for the theme's ink. */
  brand: string | null;
  headingFont: string | null;
  bodyFont: string | null;
  /** A line in the header; empty shows the name of the site. */
  title: string;
  textSize: 1 | 2 | 3;
  showPrices: boolean;
  showAllergens: boolean;
  showLogo: boolean;
  /**
   * The kinds of price shown side by side, each in a column with a header, in the order dine in, takeaway, delivery. Empty = one price,
   * the menu's own kind, with no header (how every menu was before).
   */
  priceColumns: BoxChannel[];
  /** What heads each price column: the word, or an icon (a set table, a bag, a scooter). */
  priceHeaders: PriceHeaders;
}
export const PRICE_HEADERS = ["words", "icons"] as const;
export type PriceHeaders = (typeof PRICE_HEADERS)[number];

export const DEFAULT_LOOK: MenuLook = {
  style: "list",
  theme: "light",
  brand: null,
  headingFont: null,
  bodyFont: null,
  title: "",
  textSize: 2,
  showPrices: true,
  showAllergens: true,
  showLogo: true,
  priceColumns: [],
  priceHeaders: "words",
};

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
/** WCAG contrast ratio of two #rrggbb colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : v === 0 || v === 1 ? v === 1 : fallback);

/** Checks and tidies what the owner chose. Throws an InputError that names the field. */
export function cleanLook(input: unknown, before: MenuLook = DEFAULT_LOOK): MenuLook {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const has = (k: string) => k in o;
  const style = has("style") ? STYLES.find((s) => s === o.style) : before.style;
  if (!style) throw new InputError("Choose List, Cards or Board.", "style");
  const theme = has("theme") ? THEMES.find((s) => s === o.theme) : before.theme;
  if (!theme) throw new InputError("Choose light, dark or high contrast.", "theme");
  let brand = before.brand;
  if (has("brand")) {
    let raw = o.brand == null || o.brand === "" ? null : String(o.brand).trim().toLowerCase();
    if (raw !== null && /^[0-9a-f]{6}$/.test(raw)) raw = "#" + raw;
    if (raw !== null && !/^#[0-9a-f]{6}$/.test(raw)) throw new InputError("Give the colour as six digits, like #b4472a.", "brand");
    brand = raw;
  }
  const font = (key: "headingFont" | "bodyFont"): string | null => {
    if (!has(key)) return before[key];
    if (o[key] == null || o[key] === "") return null;
    if (!fontShaped(o[key])) throw new InputError("Choose a font from the list. Other fonts can't be used.", key);
    return String(o[key]);
  };
  const headingFont = font("headingFont");
  const bodyFont = font("bodyFont");
  const title = has("title") ? String(o.title ?? "").trim() : before.title;
  if (title.length > 60) throw new InputError("Keep the title to 60 characters.", "title");
  const size = has("textSize") ? Number(o.textSize) : before.textSize;
  if (size !== 1 && size !== 2 && size !== 3) throw new InputError("Choose a text size from 1 to 3.", "textSize");
  let priceColumns = before.priceColumns;
  if (has("priceColumns")) {
    const asked = Array.isArray(o.priceColumns) ? o.priceColumns : null;
    if (!asked || asked.some((c) => !BOX_CHANNELS.some((k) => k === c)))
      throw new InputError("Choose dine in, takeaway or delivery for the price columns.", "priceColumns");
    // Always in the same order, each once, whatever order they were ticked in.
    priceColumns = BOX_CHANNELS.filter((k) => asked.includes(k));
  }
  const priceHeaders = has("priceHeaders") ? PRICE_HEADERS.find((p) => p === o.priceHeaders) : before.priceHeaders;
  if (!priceHeaders) throw new InputError("Choose words or icons above the price columns.", "priceHeaders");
  const look: MenuLook = {
    style,
    theme,
    brand,
    headingFont,
    bodyFont,
    title,
    textSize: size,
    showPrices: flag(o.showPrices, before.showPrices),
    showAllergens: flag(o.showAllergens, before.showAllergens),
    showLogo: flag(o.showLogo, before.showLogo),
    priceColumns,
    priceHeaders,
  };
  if (look.brand) {
    const ratio = contrast(look.brand, PAPER[look.theme].paper);
    if (ratio < MIN_CONTRAST)
      throw new InputError(
        `That colour is hard to read on the ${look.theme === "light" ? "white" : look.theme === "dark" ? "dark" : "black"} background (contrast ${ratio.toFixed(1)} to 1; it needs ${MIN_CONTRAST} to 1). Choose ${look.theme === "light" ? "a darker" : "a lighter"} colour.`,
        "brand",
        {
          key:
            look.theme === "light"
              ? "That colour is hard to read on the white background (contrast {{ratio}} to 1; it needs {{MIN_CONTRAST}} to 1). Choose a darker colour."
              : look.theme === "dark"
                ? "That colour is hard to read on the dark background (contrast {{ratio}} to 1; it needs {{MIN_CONTRAST}} to 1). Choose a lighter colour."
                : "That colour is hard to read on the black background (contrast {{ratio}} to 1; it needs {{MIN_CONTRAST}} to 1). Choose a lighter colour.",
          values: { ratio: ratio.toFixed(1), MIN_CONTRAST },
        },
      );
  }
  return look;
}

/** A saved look as read back: anything that no longer passes falls back to the default, so an old row never breaks a screen. */
export function readLook(text: string): MenuLook {
  try {
    return cleanLook(JSON.parse(text), DEFAULT_LOOK);
  } catch {
    return DEFAULT_LOOK;
  }
}

import { DENSITIES, THEMES, type Density, type Mode, type ThemeId } from "./tokens";

/**
 * The look of a business (ADR 0047): what the server answers as `look` on `/api/me` and on a screen's `/config`. The
 * business picks a starting look and roomy or compact for everyone, and may put its own band and button colours, a font
 * and a corner shape over it. Light, dark or high contrast stays each person's own, and in high contrast the business's
 * colours are not applied, so that mode keeps its promise.
 *
 * The values are custom properties set on an element (the page, or a preview box) through the CSSOM: no style sheet is
 * written into the page, which the CSP forbids. The lists here must match `packages/auth/src/look.ts`; a server test checks.
 */
export const LOOK_FONTS = ["archivo", "atkinson", "newsreader", "hanken", "system"] as const;
export const LOOK_CORNERS = ["square", "soft", "round"] as const;
export type LookFont = (typeof LOOK_FONTS)[number];
export type LookCorners = (typeof LOOK_CORNERS)[number];
/** The kitchen display's orders (ADR 0047, amendment of 29 Dec 2026): the same lists as `packages/auth/src/look.ts`. */
export const KITCHEN_LAYOUTS = ["cards", "list"] as const;
export const KITCHEN_COLUMNS = [2, 3, 4, 5, 6] as const;
export const KITCHEN_FIRSTS = ["order", "time", "dishes"] as const;
export const KITCHEN_TEXTS = ["normal", "large", "larger"] as const;
/** The details of an order's card a look may hide (amendment of 1 Jan 2027); the name, status and dishes are always shown. */
export const KITCHEN_CARD_PARTS = ["guests", "note", "kind", "times", "addons", "others"] as const;
export type KitchenLayout = (typeof KITCHEN_LAYOUTS)[number];
export type KitchenColumns = (typeof KITCHEN_COLUMNS)[number];
export type KitchenFirst = (typeof KITCHEN_FIRSTS)[number];
export type KitchenText = (typeof KITCHEN_TEXTS)[number];
export type KitchenCardPart = (typeof KITCHEN_CARD_PARTS)[number];
export interface KitchenLook {
  /** One card per order, or one row per order. */
  layout: KitchenLayout;
  /** Cards across; null = as many as fit. */
  columns: KitchenColumns | null;
  /** What a card shows first: the order's name, how long it has waited, or its dishes. */
  first: KitchenFirst;
  text: KitchenText;
  /** The details a card leaves out, in the order of `KITCHEN_CARD_PARTS`; empty = every detail is shown. */
  hide: KitchenCardPart[];
}
/** What a kitchen display does by itself. */
export const KITCHEN_STANDARD: KitchenLook = { layout: "cards", columns: null, first: "order", text: "normal", hide: [] };
/** Where the menus stand (amendment of 29 Dec 2026): the same lists as `packages/auth/src/look.ts`, the first value the standard place. */
export const TAB_MENU_PLACES = ["band", "row"] as const;
export const ACTION_MENU_PLACES = ["top", "bottom"] as const;
export const SIDEBAR_PLACES = ["left", "bottom"] as const;
export type TabMenuPlace = (typeof TAB_MENU_PLACES)[number];
export type ActionMenuPlace = (typeof ACTION_MENU_PLACES)[number];
export type SidebarPlace = (typeof SIDEBAR_PLACES)[number];
export interface MenuPlaces {
  /** In the band under the title, or a row on the page under the band. */
  tabMenu: TabMenuPlace;
  /** Under the band (and the tab menu), or at the bottom of the page. */
  actionMenu: ActionMenuPlace;
  /** At a desk: at the left, or the bottom bar as on a phone. A phone always has the bottom bar. */
  sidebar: SidebarPlace;
}
/** The standard places. */
export const MENUS_STANDARD: MenuPlaces = { tabMenu: "band", actionMenu: "top", sidebar: "left" };
/** The attributes the pages' style sheet reads for a menu that is not in its standard place (set by `applyLook`). */
/** Sizes as named values (ADR 0047, amendment of 1 Jan 2027): the same lists as `packages/auth/src/look.ts`. */
/** The kinds of screen a business may give a look of their own (ADR 0047, amendment of 2 January 2027); the same list as `@foodcost/auth`. */
export const LOOK_KINDS = ["backOffice", "staff", "kitchen", "customer"] as const;
export type LookKind = (typeof LOOK_KINDS)[number];

export const LOOK_TEXT_SIZES = ["normal", "large", "larger"] as const;
export const LOOK_CONTROL_SIZES = ["normal", "large"] as const;
export const LOOK_PAGE_WIDTHS = ["normal", "wide"] as const;
export type LookTextSize = (typeof LOOK_TEXT_SIZES)[number];
export type LookControlSize = (typeof LOOK_CONTROL_SIZES)[number];
export type LookPageWidth = (typeof LOOK_PAGE_WIDTHS)[number];
export interface LookSizes {
  text: LookTextSize;
  controls: LookControlSize;
  width: LookPageWidth;
}
export const SIZES_STANDARD: LookSizes = { text: "normal", controls: "normal", width: "normal" };
/** The attribute on the page's root for a size that is not the standard one; the style sheet's custom properties follow it. */
export const SIZE_ATTRIBUTES: Record<keyof LookSizes, string> = {
  text: "data-fc-text",
  controls: "data-fc-controls",
  width: "data-fc-width",
};
export const MENU_ATTRIBUTES: Record<keyof MenuPlaces, string> = {
  tabMenu: "data-fc-tab-menu",
  actionMenu: "data-fc-action-menu",
  sidebar: "data-fc-sidebar",
};

export interface LookPair {
  color: string;
  text: string;
}
export interface Look {
  theme: ThemeId;
  density: Density;
  font: LookFont | null;
  corners: LookCorners | null;
  band: LookPair | null;
  button: LookPair | null;
  /** How a kitchen display draws its orders; null = as the display does by itself. */
  kitchen: KitchenLook | null;
  /** Where the menus stand; null = the standard places. */
  menus: MenuPlaces | null;
  /** The text, button and page sizes; null = the standard ones. */
  sizes: LookSizes | null;
}

/** The families the apps ship, by font id; `system` is the device's own. */
export const LOOK_FONT_FAMILIES: Record<LookFont, string> = {
  archivo: "'Archivo Variable', system-ui, sans-serif",
  atkinson: "'Atkinson Hyperlegible Next Variable', system-ui, sans-serif",
  newsreader: "'Newsreader Variable', Georgia, serif",
  hanken: "'Hanken Grotesk Variable', system-ui, sans-serif",
  system: "system-ui, sans-serif",
};
/** How the fonts are called on the Look screen (names of typefaces, not words to translate). */
export const LOOK_FONT_NAMES: Record<LookFont, string> = {
  archivo: "Archivo",
  atkinson: "Atkinson Hyperlegible",
  newsreader: "Newsreader",
  hanken: "Hanken Grotesk",
  system: "System",
};
const CORNER_RADIUS: Record<LookCorners, string> = { square: "0px", soft: "6px", round: "14px" };

const HEX = /^#[0-9a-f]{6}$/i;
const pick = <T extends string>(list: readonly T[], v: unknown): T | null =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null;
const pairOf = (v: unknown): LookPair | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as { color?: unknown; text?: unknown };
  return typeof o.color === "string" && HEX.test(o.color) && typeof o.text === "string" && HEX.test(o.text)
    ? { color: o.color.toLowerCase(), text: o.text.toLowerCase() }
    : null;
};

const kitchenOf = (v: unknown): KitchenLook | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const n = Number(o.columns);
  return {
    layout: pick(KITCHEN_LAYOUTS, o.layout) ?? "cards",
    columns: (KITCHEN_COLUMNS as readonly number[]).includes(n) ? (n as KitchenColumns) : null,
    first: pick(KITCHEN_FIRSTS, o.first) ?? "order",
    text: pick(KITCHEN_TEXTS, o.text) ?? "normal",
    hide: Array.isArray(o.hide) ? KITCHEN_CARD_PARTS.filter((part) => (o.hide as unknown[]).includes(part)) : [],
  };
};
/** The kitchen display's choices of a look, filled in with the standard ones where nothing was chosen. */
export const kitchenLookOf = (look: Look | null | undefined): KitchenLook => look?.kitchen ?? KITCHEN_STANDARD;

const menusOf = (v: unknown): MenuPlaces | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  return {
    tabMenu: pick(TAB_MENU_PLACES, o.tabMenu) ?? "band",
    actionMenu: pick(ACTION_MENU_PLACES, o.actionMenu) ?? "top",
    sidebar: pick(SIDEBAR_PLACES, o.sidebar) ?? "left",
  };
};
/** Where a look puts the menus, the standard places where it chose nothing. */
export const menuPlacesOf = (look: Look | null | undefined): MenuPlaces => look?.menus ?? MENUS_STANDARD;

/**
 * The look an app follows from `/api/me`'s business: the resolved look of its kind (`looks.<kind>`, its own or the business's) where
 * the server answers one, else the business's `look` (an older server). Raw: the caller hands it to `rememberLook`.
 */
export function lookOfKind(company: unknown, kind: LookKind): unknown {
  if (!company || typeof company !== "object") return null;
  const c = company as { look?: unknown; looks?: unknown };
  const looks = c.looks && typeof c.looks === "object" ? (c.looks as Record<string, unknown>) : null;
  return looks && kind in looks ? looks[kind] : (c.look ?? null);
}

/** Reads a look as the server answered it; anything that is not one is null (the standard look). */
export function parseLook(raw: unknown): Look | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const theme = pick(THEMES, o.theme);
  if (!theme) return null;
  return {
    theme,
    density: pick(DENSITIES, o.density) ?? "comfortable",
    font: pick(LOOK_FONTS, o.font),
    corners: pick(LOOK_CORNERS, o.corners),
    band: pairOf(o.band),
    button: pairOf(o.button),
    kitchen: kitchenOf(o.kitchen),
    menus: menusOf(o.menus),
    sizes: sizesOf(o.sizes),
  };
}

const sizesOf = (v: unknown): LookSizes | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  return {
    text: pick(LOOK_TEXT_SIZES, o.text) ?? "normal",
    controls: pick(LOOK_CONTROL_SIZES, o.controls) ?? "normal",
    width: pick(LOOK_PAGE_WIDTHS, o.width) ?? "normal",
  };
};
/** The sizes of a look, filled in with the standard ones where nothing was chosen. */
export const lookSizesOf = (look: Look | null | undefined): LookSizes => look?.sizes ?? SIZES_STANDARD;

/** The properties a look lays over the starting look's tokens. Empty for the standard look, and no colours in high contrast. */
export const LOOK_PROPERTIES = [
  "--fc-header",
  "--fc-on-header",
  "--fc-action",
  "--fc-on-action",
  "--fc-radius-control",
  "--fc-font-body",
  "--fc-font-display",
  "--fc-font-numbers",
  "--fc-number-stretch",
] as const;
export function lookProperties(look: Look | null, mode: Mode): Partial<Record<(typeof LOOK_PROPERTIES)[number], string>> {
  if (!look) return {};
  const out: Partial<Record<(typeof LOOK_PROPERTIES)[number], string>> = {};
  if (mode !== "contrast") {
    if (look.band) {
      out["--fc-header"] = look.band.color;
      out["--fc-on-header"] = look.band.text;
    }
    if (look.button) {
      out["--fc-action"] = look.button.color;
      out["--fc-on-action"] = look.button.text;
    }
  }
  if (look.corners) out["--fc-radius-control"] = CORNER_RADIUS[look.corners];
  if (look.font) {
    const family = LOOK_FONT_FAMILIES[look.font];
    out["--fc-font-body"] = family;
    out["--fc-font-display"] = family;
    out["--fc-font-numbers"] = family;
    // The narrow numbers are Archivo's own width axis; another family is drawn at its normal width.
    out["--fc-number-stretch"] = "100%";
  }
  return out;
}

/*
 * Where the page on show puts its menus itself (ADR 0050, third step: a template whose menus are not locked says, per type of
 * page, where they stand). Set by the template store for the page's root only; the look's places hold everywhere else and
 * while no page says otherwise. Kept here, beside `applyLook`, so that whoever lays the look on the root again (the provider,
 * after /me or a change of mode) keeps the page's places.
 */
let pageMenus: MenuPlaces | null = null;
let root: { el: HTMLElement; look: Look | null; mode: Mode } | null = null;
export function setPageMenus(places: MenuPlaces | null): void {
  if (JSON.stringify(places) === JSON.stringify(pageMenus)) return;
  pageMenus = places;
  if (root) applyLook(root.el, root.look, root.mode);
}
/** Where the menus stand on the page on show: its own places where its template gave it some, else the look's. */
export const shownMenuPlaces = (look: Look | null | undefined): MenuPlaces => pageMenus ?? menuPlacesOf(look);

/**
 * Lays the look on an element (the page, or a preview box) and takes off what an earlier look set: the custom properties, and
 * one attribute per menu that is not in its standard place (`MENU_ATTRIBUTES`) and per size that is not the standard one
 * (`SIZE_ATTRIBUTES`), which the style sheet draws; no script moves a menu or sets a size.
 * On the page's root the page's own places (`setPageMenus`) win over the look's.
 */
export function applyLook(el: HTMLElement, look: Look | null, mode: Mode): void {
  const props = lookProperties(look, mode);
  for (const name of LOOK_PROPERTIES) {
    const value = props[name];
    if (value) el.style.setProperty(name, value);
    else el.style.removeProperty(name);
  }
  const onRoot = typeof document !== "undefined" && el === document.documentElement;
  if (onRoot) root = { el, look, mode };
  const places = onRoot ? shownMenuPlaces(look) : menuPlacesOf(look);
  for (const menu of Object.keys(MENU_ATTRIBUTES) as (keyof MenuPlaces)[]) {
    if (places[menu] === MENUS_STANDARD[menu]) el.removeAttribute(MENU_ATTRIBUTES[menu]);
    else el.setAttribute(MENU_ATTRIBUTES[menu], places[menu]);
  }
  const sizes = lookSizesOf(look);
  for (const size of Object.keys(SIZE_ATTRIBUTES) as (keyof LookSizes)[]) {
    if (sizes[size] === SIZES_STANDARD[size]) el.removeAttribute(SIZE_ATTRIBUTES[size]);
    else el.setAttribute(SIZE_ATTRIBUTES[size], sizes[size]);
  }
}

import { InputError, type CompanyScope } from "@foodcost/db";

/**
 * The look of a business (ADR 0047): one small set of choices that every app follows for everyone in the business,
 * kept in company_settings as "ui.look" (JSON) and in the backup file. A person keeps light, dark or high contrast
 * for themselves; the business decides the rest. What a value may be is fixed here, so a look is settings only: never
 * a colour that cannot be read, never a font this server does not have, never a style sheet or script of the business's own.
 *
 * The lists here must match the shared design package (`packages/ui/src/tokens.ts`, `look.ts`); a server test keeps them in step.
 */
export const LOOK_SETTING = "ui.look";
/** The looks a business keeps under a name (its library), as JSON `{ v: 1, looks: SavedLook[] }`; the live one is `ui.look`. */
export const LOOKS_SETTING = "ui.looks";
export const LOOKS_MAX = 20;
export const LOOK_NAME_MAX = 40;

/** The ready-made looks a business starts from. */
export const LOOK_THEMES = ["ticket", "label", "menu"] as const;
export const LOOK_DENSITIES = ["comfortable", "compact"] as const;
/** The fonts a business may put on everything (the ones the apps ship). `system` is the device's own. */
export const LOOK_FONTS = ["archivo", "atkinson", "newsreader", "hanken", "system"] as const;
export const LOOK_CORNERS = ["square", "soft", "round"] as const;
/** The kitchen display's orders (amendment of 29 Dec 2026): one card per order, or one row per order. */
export const KITCHEN_LAYOUTS = ["cards", "list"] as const;
/** How many cards across; null = as many as fit. */
export const KITCHEN_COLUMNS = [2, 3, 4, 5, 6] as const;
/** What a card shows first: the order's name (its table), how long it has waited, or its dishes. */
export const KITCHEN_FIRSTS = ["order", "time", "dishes"] as const;
export const KITCHEN_TEXTS = ["normal", "large", "larger"] as const;
/**
 * The details of an order's card a look may hide (amendment of 1 Jan 2027): the number of guests, the order's note, the dine-in or
 * takeout chip, the booked and accepted times, the add-ons and notes of the dishes, and the line with the other stations' dishes.
 * What is not hidden is shown as the display does by itself; the name of the order, its status and its dishes are always shown.
 */
export const KITCHEN_CARD_PARTS = ["guests", "note", "kind", "times", "addons", "others"] as const;
/**
 * Where the menus stand (amendment of 29 Dec 2026, movable menus): the tab menu in the band or as a row under it, the action menu
 * under the band (at the top) or at the bottom of the page, and the sidebar at the left of a desk window or as the bottom bar there
 * too (on a phone the sidebar is always the bottom bar). The first value of each list is the standard place.
 */
export const TAB_MENU_PLACES = ["band", "row"] as const;
export const ACTION_MENU_PLACES = ["top", "bottom"] as const;
export const SIDEBAR_PLACES = ["left", "bottom"] as const;
/**
 * Sizes as named values (amendment of 1 Jan 2027): the text (one scale for every size the style sheets name), the buttons and rows
 * (the height a finger needs), and the width of a page at a desk. The first value of each list is the standard one.
 */
export const LOOK_TEXT_SIZES = ["normal", "large", "larger"] as const;
export const LOOK_CONTROL_SIZES = ["normal", "large"] as const;
export const LOOK_PAGE_WIDTHS = ["normal", "wide"] as const;
/** Text against its background: WCAG AA for normal text. A pair under it is refused, never saved. */
export const LOOK_MIN_CONTRAST = 4.5;

export type LookTheme = (typeof LOOK_THEMES)[number];
export type LookDensity = (typeof LOOK_DENSITIES)[number];
export type LookFont = (typeof LOOK_FONTS)[number];
export type LookCorners = (typeof LOOK_CORNERS)[number];
export type KitchenLayout = (typeof KITCHEN_LAYOUTS)[number];
export type KitchenColumns = (typeof KITCHEN_COLUMNS)[number];
export type KitchenFirst = (typeof KITCHEN_FIRSTS)[number];
export type KitchenText = (typeof KITCHEN_TEXTS)[number];
export type KitchenCardPart = (typeof KITCHEN_CARD_PARTS)[number];
export type TabMenuPlace = (typeof TAB_MENU_PLACES)[number];
export type ActionMenuPlace = (typeof ACTION_MENU_PLACES)[number];
export type SidebarPlace = (typeof SIDEBAR_PLACES)[number];
export type LookTextSize = (typeof LOOK_TEXT_SIZES)[number];
export type LookControlSize = (typeof LOOK_CONTROL_SIZES)[number];
export type LookPageWidth = (typeof LOOK_PAGE_WIDTHS)[number];

/** The sizes of a look; every field has the standard value when the business chose nothing. */
export interface LookSizes {
  text: LookTextSize;
  controls: LookControlSize;
  width: LookPageWidth;
}

/** Where the three menus of a page stand; every field has the standard place when the business chose nothing. */
export interface MenuPlaces {
  tabMenu: TabMenuPlace;
  actionMenu: ActionMenuPlace;
  sidebar: SidebarPlace;
}

/** How a kitchen display draws its orders; every field has the display's standard value when the business chose nothing. */
export interface KitchenLook {
  layout: KitchenLayout;
  columns: KitchenColumns | null;
  first: KitchenFirst;
  text: KitchenText;
  /** The details a card leaves out, in the order of `KITCHEN_CARD_PARTS`; empty = every detail is shown. */
  hide: KitchenCardPart[];
}

/** A background and the text on it, both #rrggbb. */
export interface LookPair {
  color: string;
  text: string;
}

export interface Look {
  theme: LookTheme;
  density: LookDensity;
  /** null = the starting look's own font. */
  font: LookFont | null;
  /** null = the starting look's own corners. */
  corners: LookCorners | null;
  /** The band at the top of every page; null = the starting look's own colours. */
  band: LookPair | null;
  /** The main button and the current menu item; null = the starting look's own. */
  button: LookPair | null;
  /** How a kitchen display draws its orders; null = as the display does by itself. */
  kitchen: KitchenLook | null;
  /** Where the menus stand on every page; null = the standard places. */
  menus: MenuPlaces | null;
  /** The text, button and page sizes; null = the standard ones. */
  sizes: LookSizes | null;
}

/** A look kept under a name, so a business can hold several and start one from another. */
export interface SavedLook extends Look {
  id: string;
  name: string;
  updatedAt: number;
}

/** WCAG 2.2 contrast ratio between two #rrggbb colours (the same rule as `contrastRatio` in `@foodcost/ui`). */
export function lookContrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

const HEX = /^#[0-9a-f]{6}$/;
const colour = (v: unknown, field: string): string => {
  const text = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!HEX.test(text)) throw new InputError("Choose a colour.", field);
  return text;
};
const oneOf = <T extends string>(list: readonly T[], v: unknown, field: string, what: string): T => {
  if (typeof v === "string" && (list as readonly string[]).includes(v)) return v as T;
  throw new InputError(`Choose ${what} from the list.`, field);
};
const optional = <T extends string>(list: readonly T[], v: unknown, field: string, what: string): T | null =>
  v == null || v === "" ? null : oneOf(list, v, field, what);

/** A background and its text, or nothing: the two always come together, so the pair can be checked. */
function pair(v: unknown, field: string, what: string): LookPair | null {
  if (v == null) return null;
  if (typeof v !== "object") throw new InputError(`Send the ${what} colours as a pair.`, field);
  const o = v as { color?: unknown; text?: unknown };
  const color = colour(o.color, field);
  const text = colour(o.text, `${field}Text`);
  const ratio = lookContrast(color, text);
  if (ratio < LOOK_MIN_CONTRAST) {
    throw new InputError(
      `The text on the ${what} would be hard to read: contrast ${ratio.toFixed(1)} to 1, and it needs ${LOOK_MIN_CONTRAST} to 1. Choose a lighter or darker text colour.`,
      `${field}Text`,
    );
  }
  return { color, text };
}

/** The kitchen display's choices, or null when none were made (an object with nothing chosen is null too). */
function kitchen(v: unknown): KitchenLook | null {
  if (v == null) return null;
  if (typeof v !== "object") throw new InputError("Send the kitchen display choices as an object.", "kitchen");
  const o = v as Record<string, unknown>;
  const columns =
    o.columns == null || o.columns === ""
      ? null
      : (KITCHEN_COLUMNS as readonly number[]).includes(Number(o.columns))
        ? (Number(o.columns) as KitchenColumns)
        : null;
  if (o.columns != null && o.columns !== "" && columns === null) {
    throw new InputError("Choose how many cards across from the list.", "kitchenColumns");
  }
  const out: KitchenLook = {
    layout: oneOf(KITCHEN_LAYOUTS, o.layout ?? "cards", "kitchenLayout", "cards or a list"),
    columns,
    first: oneOf(KITCHEN_FIRSTS, o.first ?? "order", "kitchenFirst", "what a card shows first"),
    text: oneOf(KITCHEN_TEXTS, o.text ?? "normal", "kitchenText", "a text size"),
    hide: hidden(o.hide),
  };
  const standard =
    out.layout === "cards" && out.columns === null && out.first === "order" && out.text === "normal" && out.hide.length === 0;
  return standard ? null : out;
}

/** The details a card leaves out: names from the list only, each once, in the list's order. */
function hidden(v: unknown): KitchenCardPart[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new InputError("Send the details a card leaves out as a list.", "kitchenHide");
  for (const part of v) {
    if (!(KITCHEN_CARD_PARTS as readonly unknown[]).includes(part)) {
      throw new InputError("Choose the details a card leaves out from the list.", "kitchenHide");
    }
  }
  return KITCHEN_CARD_PARTS.filter((part) => v.includes(part));
}

/** Where the menus stand, or null when every one is in its standard place (an object with nothing chosen is null too). */
function menus(v: unknown): MenuPlaces | null {
  if (v == null) return null;
  if (typeof v !== "object") throw new InputError("Send the places of the menus as an object.", "menus");
  const o = v as Record<string, unknown>;
  const out: MenuPlaces = {
    tabMenu: oneOf(TAB_MENU_PLACES, o.tabMenu ?? "band", "menusTabMenu", "a place for the tab menu"),
    actionMenu: oneOf(ACTION_MENU_PLACES, o.actionMenu ?? "top", "menusActionMenu", "a place for the action menu"),
    sidebar: oneOf(SIDEBAR_PLACES, o.sidebar ?? "left", "menusSidebar", "a place for the sidebar"),
  };
  const standard = out.tabMenu === "band" && out.actionMenu === "top" && out.sidebar === "left";
  return standard ? null : out;
}

/** The sizes, or null when every one is standard (an object with nothing chosen is null too). */
function sizes(v: unknown): LookSizes | null {
  if (v == null) return null;
  if (typeof v !== "object") throw new InputError("Send the sizes as an object.", "sizes");
  const o = v as Record<string, unknown>;
  const out: LookSizes = {
    text: oneOf(LOOK_TEXT_SIZES, o.text ?? "normal", "sizesText", "a text size"),
    controls: oneOf(LOOK_CONTROL_SIZES, o.controls ?? "normal", "sizesControls", "a size for buttons and rows"),
    width: oneOf(LOOK_PAGE_WIDTHS, o.width ?? "normal", "sizesWidth", "a page width"),
  };
  const standard = out.text === "normal" && out.controls === "normal" && out.width === "normal";
  return standard ? null : out;
}

/** What someone sent as the business's look, checked; throws `InputError` with the field that is wrong. */
export function cleanLook(input: unknown): Look {
  if (!input || typeof input !== "object") throw new InputError("Send the look as an object.", "theme");
  const o = input as Record<string, unknown>;
  return {
    theme: oneOf(LOOK_THEMES, o.theme, "theme", "a starting look"),
    density: oneOf(LOOK_DENSITIES, o.density ?? "comfortable", "density", "roomy or compact"),
    font: optional(LOOK_FONTS, o.font, "font", "a font"),
    corners: optional(LOOK_CORNERS, o.corners, "corners", "a corner shape"),
    band: pair(o.band, "band", "band"),
    button: pair(o.button, "button", "button"),
    kitchen: kitchen(o.kitchen),
    menus: menus(o.menus),
    sizes: sizes(o.sizes),
  };
}

/** The business's look, or null while it follows the standard one. A saved value that no longer passes the check is treated as none. */
export async function getLook(scope: CompanyScope): Promise<Look | null> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", LOOK_SETTING).executeTakeFirst();
  if (!row?.value) return null;
  try {
    return cleanLook(JSON.parse(row.value));
  } catch {
    return null;
  }
}

/** Saves the look; `null` goes back to the standard one. */
export async function setLook(scope: CompanyScope, look: Look | null, now = Date.now()): Promise<void> {
  if (!look) {
    await scope.deleteFrom("company_settings").where("key", "=", LOOK_SETTING).execute();
    return;
  }
  const value = JSON.stringify({ v: 1, ...look });
  await scope
    .insertInto("company_settings", { key: LOOK_SETTING, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}

/** A name for a saved look: 1 to `LOOK_NAME_MAX` characters once trimmed. */
export function cleanLookName(v: unknown): string {
  const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!name) throw new InputError("Give the look a name.", "name");
  if (name.length > LOOK_NAME_MAX) throw new InputError(`Keep the name under ${LOOK_NAME_MAX} characters.`, "name");
  return name;
}

function savedLookOf(raw: unknown): SavedLook | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id || typeof o.name !== "string") return null;
  try {
    return { ...cleanLook(o), id: o.id, name: cleanLookName(o.name), updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0 };
  } catch {
    return null;
  }
}

/** The looks the business keeps under a name, in the order they were made. One that no longer passes the check is left out. */
export async function listSavedLooks(scope: CompanyScope): Promise<SavedLook[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", LOOKS_SETTING).executeTakeFirst();
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value) as { looks?: unknown };
    const list = Array.isArray(parsed?.looks) ? parsed.looks : [];
    return list.map(savedLookOf).filter((l): l is SavedLook => l !== null);
  } catch {
    return [];
  }
}

async function writeSavedLooks(scope: CompanyScope, looks: SavedLook[], now: number): Promise<void> {
  const value = JSON.stringify({ v: 1, looks });
  await scope
    .insertInto("company_settings", { key: LOOKS_SETTING, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}

/**
 * Keeps a look under a name: a new one (no `id`) or a changed one. Names are unique in the business, capitals or not;
 * at most `LOOKS_MAX` looks. The look itself goes through `cleanLook`, so a saved look has passed the check like the live one.
 */
export async function saveSavedLook(
  scope: CompanyScope,
  input: { id?: string | null; name: unknown; look: unknown },
  now = Date.now(),
): Promise<SavedLook> {
  const name = cleanLookName(input.name);
  const look = cleanLook(input.look);
  const looks = await listSavedLooks(scope);
  const id = typeof input.id === "string" && input.id ? input.id : null;
  const at = id ? looks.findIndex((l) => l.id === id) : -1;
  if (id && at < 0) throw new InputError("That saved look is gone.", "id");
  if (looks.some((l, i) => i !== at && l.name.toLowerCase() === name.toLowerCase())) {
    throw new InputError("Another saved look has that name. Choose another.", "name");
  }
  if (at < 0 && looks.length >= LOOKS_MAX) throw new InputError(`A business keeps at most ${LOOKS_MAX} looks. Delete one first.`, "name");
  const saved: SavedLook = { ...look, id: id ?? crypto.randomUUID(), name, updatedAt: now };
  const next = at < 0 ? [...looks, saved] : looks.map((l, i) => (i === at ? saved : l));
  await writeSavedLooks(scope, next, now);
  return saved;
}

/** Forgets a saved look; the live look is untouched. A look that is already gone is no error. */
export async function removeSavedLook(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  const looks = await listSavedLooks(scope);
  if (!looks.some((l) => l.id === id)) return;
  await writeSavedLooks(
    scope,
    looks.filter((l) => l.id !== id),
    now,
  );
}

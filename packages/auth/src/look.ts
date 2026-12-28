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

/** The ready-made looks a business starts from. */
export const LOOK_THEMES = ["ticket", "label", "menu"] as const;
export const LOOK_DENSITIES = ["comfortable", "compact"] as const;
/** The fonts a business may put on everything (the ones the apps ship). `system` is the device's own. */
export const LOOK_FONTS = ["archivo", "atkinson", "newsreader", "hanken", "system"] as const;
export const LOOK_CORNERS = ["square", "soft", "round"] as const;
/** Text against its background: WCAG AA for normal text. A pair under it is refused, never saved. */
export const LOOK_MIN_CONTRAST = 4.5;

export type LookTheme = (typeof LOOK_THEMES)[number];
export type LookDensity = (typeof LOOK_DENSITIES)[number];
export type LookFont = (typeof LOOK_FONTS)[number];
export type LookCorners = (typeof LOOK_CORNERS)[number];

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

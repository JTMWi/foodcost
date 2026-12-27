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
  };
}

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

/** Lays the look on an element (the page, or a preview box) and takes off what an earlier look set. */
export function applyLook(el: HTMLElement, look: Look | null, mode: Mode): void {
  const props = lookProperties(look, mode);
  for (const name of LOOK_PROPERTIES) {
    const value = props[name];
    if (value) el.style.setProperty(name, value);
    else el.style.removeProperty(name);
  }
}

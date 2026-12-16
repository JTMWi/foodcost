import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/db";
import { FONT_RANGES, FONTS, fontById, type FontFamily, type FontMood } from "./fonts.ts";
import { ADDED_FONTS_MAX, FONT_FILE_MAX_BYTES, FONT_LICENCE_MAX_BYTES } from "./limits.ts";

/*
 * Fonts a business adds to its menus by name (ADR 0029, amendment "added fonts"). The owner types the name of a Google font; the server
 * fetches that family once from the Fontsource packages (the same open-licence files the built-in list is copied from at build time),
 * checks that it is a Google font under the SIL Open Font License, keeps the files and the licence text in the database and serves them
 * itself. A screen or a guest's browser never asks Google or any other site for a font. Fetching happens before the company
 * transaction opens (`fetchFont`), saving inside it (`addFont`). This package asks no other host itself: the caller hands in the getter.
 */

/** Where the families are fetched from: one folder per family and version. `FONT_SOURCE_BASE` names another place (tests). */
export const FONT_SOURCE = "https://cdn.jsdelivr.net/npm/@fontsource/";
const source = () => (process.env.FONT_SOURCE_BASE || FONT_SOURCE).replace(/\/*$/, "/");

/** A GET that answers with the status and the bytes (the server's `safeGet`). */
export type FontGetter = (url: string, opts: { maxBytes: number }) => Promise<{ status: number; raw: Uint8Array; text: string }>;

export interface FetchedFont {
  fontId: string;
  name: string;
  mood: FontMood;
  version: string;
  licence: string;
  faces: string;
  files: { name: string; data: Uint8Array }[];
}
/** A family in a business's own list: a `FontFamily` that says it was added. */
export interface AddedFont extends FontFamily {
  added: true;
}

const MOOD_OF: Record<string, FontMood> = {
  serif: "serif",
  "sans-serif": "sans",
  display: "display",
  handwriting: "script",
  monospace: "sans",
};

/** The family's id from what was typed: a name such as "Josefin Sans", or the address of its page on fonts.google.com. */
export function fontIdOf(typed: unknown): string {
  let name = typeof typed === "string" ? typed.trim() : "";
  const page = /fonts\.google\.com\/(?:specimen\/|.*[?&]family=)([^/?&#:]+)/i.exec(name);
  if (page) {
    try {
      name = decodeURIComponent(page[1]!.replace(/\+/g, " "));
    } catch {
      name = "";
    }
  }
  const id = name
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!id) throw new InputError("Type the name of the font as Google Fonts writes it, such as Josefin Sans.", "name");
  if (id.length > 60 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
    throw new InputError(
      "A font name has only letters, digits and spaces. Type it as Google Fonts writes it, such as Josefin Sans.",
      "name",
    );
  return id;
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
function parse(text: string): Record<string, unknown> {
  try {
    return record(JSON.parse(text));
  } catch {
    return {};
  }
}
const isWoff2 = (b: Uint8Array) => b.length > 48 && b[0] === 0x77 && b[1] === 0x4f && b[2] === 0x46 && b[3] === 0x32;

/**
 * Fetches a family by what the owner typed. Refuses, with a sentence for the owner, a name that is no Google font, a font under another
 * licence than the SIL Open Font License, and one without Latin letters. Takes regular and bold (the nearest weights the family has)
 * with their italics, for Latin and Latin Extended: at most eight files. Saves nothing.
 */
export async function fetchFont(get: FontGetter, typed: unknown): Promise<FetchedFont> {
  const fontId = fontIdOf(typed);
  if (fontById(fontId)) throw new InputError("That font is already in the list.", "name");
  const ask = async (url: string, maxBytes: number) => {
    try {
      return await get(url, { maxBytes });
    } catch (e) {
      throw new InputError(
        `The font could not be fetched: ${e instanceof Error ? e.message : "no answer"} This server needs to reach cdn.jsdelivr.net once per font. Try again later.`,
        "name",
        {
          key: "The font could not be fetched: {{v1}} This server needs to reach cdn.jsdelivr.net once per font. Try again later.",
          values: { v1: e instanceof Error ? e.message : "no answer" },
        },
      );
    }
  };
  const base = `${source()}${fontId}`;
  const pack = await ask(`${base}/package.json`, 64 * 1024);
  if (pack.status === 404)
    throw new InputError(
      "No Google font with that name was found. Check the spelling on fonts.google.com and type the name as it is written there.",
      "name",
    );
  const version = String(parse(pack.text).version ?? "");
  if (pack.status !== 200 || !/^\d+\.\d+\.\d+$/.test(version))
    throw new InputError("The font could not be fetched: the font service gave an answer that can't be read. Try again later.", "name");
  const at = `${base}@${version}`;
  const metaAnswer = await ask(`${at}/metadata.json`, 64 * 1024);
  const meta = metaAnswer.status === 200 ? parse(metaAnswer.text) : {};
  const name = typeof meta.family === "string" ? meta.family.trim() : "";
  // The name goes into a style sheet between quotes, so nothing that could end the quotes is taken.
  if (meta.id !== fontId || !/^[\p{L}\p{N} .+-]{1,80}$/u.test(name))
    throw new InputError("The font could not be fetched: the font service gave an answer that can't be read. Try again later.", "name");
  if (meta.type !== "google")
    throw new InputError(`${name} is not a Google font, so it can't be added.`, "name", {
      key: "{{name}} is not a Google font, so it can't be added.",
      values: { name },
    });
  const licenceAnswer = await ask(`${at}/LICENSE`, FONT_LICENCE_MAX_BYTES);
  const licence = licenceAnswer.status === 200 ? licenceAnswer.text : "";
  if (!/^OFL/i.test(String(record(meta.license).type ?? "")) || !/SIL OPEN FONT LICENSE/i.test(licence))
    throw new InputError(
      `${name} is not under the SIL Open Font License, so this server may not keep and serve it. Choose another font.`,
      "name",
      {
        key: "{{name}} is not under the SIL Open Font License, so this server may not keep and serve it. Choose another font.",
        values: { name },
      },
    );
  const numbers = (Array.isArray(meta.weights) ? meta.weights : []).map(Number).filter((n) => Number.isInteger(n) && n >= 100 && n <= 900);
  const styles = (Array.isArray(meta.styles) ? meta.styles : []).map(String);
  const subsets = (Array.isArray(meta.subsets) ? meta.subsets : []).map(String);
  if (!subsets.includes("latin") || numbers.length === 0 || !styles.includes("normal"))
    throw new InputError(`${name} has no upright Latin letters, so a menu can't use it. Choose another font.`, "name", {
      key: "{{name}} has no upright Latin letters, so a menu can't use it. Choose another font.",
      values: { name },
    });
  // Regular is 400 or the nearest the family has; bold is 700, or its heaviest weight when that is clearly heavier than regular.
  const regular = numbers.reduce((best, n) => (Math.abs(n - 400) < Math.abs(best - 400) ? n : best), numbers[0]!);
  const heavier = numbers.filter((n) => n >= regular + 200);
  const bold = numbers.includes(700) && 700 > regular ? 700 : heavier.length ? Math.max(...heavier) : null;
  const files: FetchedFont["files"] = [];
  let faces = "";
  for (const [shown, weight, style] of [
    [400, regular, "normal"],
    [700, bold, "normal"],
    [400, regular, "italic"],
    [700, bold, "italic"],
  ] as const) {
    if (weight === null || !styles.includes(style)) continue;
    for (const subset of ["latin-ext", "latin"] as const) {
      if (!subsets.includes(subset)) continue;
      const file = `${fontId}-${subset}-${weight}-${style}.woff2`;
      const got = await ask(`${at}/files/${file}`, FONT_FILE_MAX_BYTES);
      if (got.status !== 200 || !isWoff2(got.raw)) continue;
      files.push({ name: file, data: new Uint8Array(got.raw) });
      faces += `@font-face{font-family:"${name}";font-style:${style};font-weight:${shown};font-display:swap;src:url("./${file}") format("woff2");unicode-range:${FONT_RANGES[subset]}}\n`;
    }
  }
  if (!files.some((f) => f.name === `${fontId}-latin-${regular}-normal.woff2`))
    throw new InputError(`The files of ${name} could not be fetched. Try again later.`, "name", {
      key: "The files of {{name}} could not be fetched. Try again later.",
      values: { name },
    });
  return { fontId, name, mood: MOOD_OF[String(meta.category)] ?? "sans", version, licence, faces, files };
}

const MOODS: readonly FontMood[] = ["serif", "sans", "rounded", "slab", "display", "script", "condensed"];
const toFont = (r: { font_id: string; name: string; mood: string }): AddedFont => ({
  id: r.font_id,
  name: r.name,
  mood: MOODS.find((m) => m === r.mood) ?? "sans",
  added: true,
});

/** The families this business added, by name. */
export async function listAddedFonts(scope: CompanyScope): Promise<AddedFont[]> {
  const rows = await scope.selectFrom("menu_fonts").select(["font_id", "name", "mood"]).orderBy("name").execute();
  return rows.map(toFont);
}

/** Every family a menu of this business may name: the built-in list and what the business added. */
export async function fontsFor(scope: CompanyScope): Promise<Map<string, FontFamily & { added?: true }>> {
  return new Map<string, FontFamily & { added?: true }>([
    ...FONTS.map((f) => [f.id, f] as const),
    ...(await listAddedFonts(scope)).map((f) => [f.id, f] as const),
  ]);
}

/** Keeps a fetched family for this business. */
export async function addFont(scope: CompanyScope, font: FetchedFont, by: { userId: string | null; now?: number }): Promise<AddedFont> {
  const have = await scope.selectFrom("menu_fonts").select("font_id").execute();
  if (have.some((r) => r.font_id === font.fontId)) throw new InputError("That font is already in the list.", "name");
  if (have.length >= ADDED_FONTS_MAX)
    throw new InputError(`A business can add ${ADDED_FONTS_MAX} fonts. Remove one you don't use first.`, "name", {
      key: "A business can add {{ADDED_FONTS_MAX}} fonts. Remove one you don't use first.",
      values: { ADDED_FONTS_MAX },
    });
  // Files left by a font that was removed in another way than `removeFont` would clash with the new ones.
  await scope.deleteFrom("menu_font_files").where("font_id", "=", font.fontId).execute();
  for (const f of font.files)
    await scope
      .insertInto("menu_font_files", { id: crypto.randomUUID(), font_id: font.fontId, name: f.name, size: f.data.length, data: f.data })
      .execute();
  const row = {
    id: crypto.randomUUID(),
    font_id: font.fontId,
    name: font.name,
    mood: font.mood,
    version: font.version,
    licence: font.licence,
    faces: font.faces,
    created_by: by.userId,
    created_at: by.now ?? Date.now(),
  };
  await scope.insertInto("menu_fonts", row).execute();
  return toFont(row);
}

/** The font ids a saved menu row names, read from its JSON as it is. */
function namedFonts(row: { look: string; layout: string }): string[] {
  const ids: unknown[] = [];
  try {
    const look = record(JSON.parse(row.look));
    ids.push(look.headingFont, look.bodyFont);
  } catch {
    /* an unreadable look names no font */
  }
  try {
    const boxes = record(JSON.parse(row.layout)).boxes;
    if (Array.isArray(boxes)) for (const b of boxes) ids.push(record(b).font);
  } catch {
    /* an unreadable layout names no font */
  }
  return ids.filter((x): x is string => typeof x === "string" && x !== "");
}

/** Takes an added family away. Refused while one of the business's menus uses it. False when it was not there. */
export async function removeFont(scope: CompanyScope, fontId: string): Promise<boolean> {
  const row = await scope.selectFrom("menu_fonts").select(["id", "name"]).where("font_id", "=", fontId).executeTakeFirst();
  if (!row) return false;
  const menus = await scope.selectFrom("menus").select(["name", "look", "layout"]).orderBy("name").execute();
  const using = menus.filter((m) => namedFonts(m).includes(fontId)).map((m) => m.name);
  if (using.length)
    throw new InputError(
      `${row.name} is used by ${using.length === 1 ? `the menu "${using[0]}"` : `${using.length} menus (${using.map((n) => `"${n}"`).join(", ")})`}. Choose another font there first.`,
      "font",
      {
        key: "{{name}} is used by {{v1}}. Choose another font there first.",
        values: {
          name: row.name,
          v1: using.length === 1 ? `the menu "${using[0]}"` : `${using.length} menus (${using.map((n) => `"${n}"`).join(", ")})`,
        },
      },
    );
  await scope.deleteFrom("menu_font_files").where("font_id", "=", fontId).execute();
  await scope.deleteFrom("menu_fonts").where("id", "=", row.id).execute();
  return true;
}

/** Refuses a menu that names a font the business does not have. */
export async function refuseUnknownFonts(scope: CompanyScope, ids: (string | null)[], field: string): Promise<void> {
  const named = [...new Set(ids.filter((x): x is string => !!x && !fontById(x)))];
  if (named.length === 0) return;
  const have = new Set((await scope.selectFrom("menu_fonts").select("font_id").execute()).map((r) => r.font_id));
  if (named.some((id) => !have.has(id))) throw new InputError("Choose a font from the list. Other fonts can't be used.", field);
}

/** One file of an added family as a page asks for it: its style sheet, its licence text or a font file. Null when there is none. */
export async function addedFontFile(
  scope: CompanyScope,
  fontId: string,
  file: string,
): Promise<{ type: string; body: string | Uint8Array } | null> {
  if (file === "faces.css" || file === "LICENSE.txt") {
    const row = await scope.selectFrom("menu_fonts").select(["faces", "licence"]).where("font_id", "=", fontId).executeTakeFirst();
    if (!row) return null;
    return file === "faces.css"
      ? { type: "text/css; charset=utf-8", body: row.faces }
      : { type: "text/plain; charset=utf-8", body: row.licence };
  }
  if (!/^[a-z0-9-]{1,100}\.woff2$/.test(file)) return null;
  const row = await scope
    .selectFrom("menu_font_files")
    .select("data")
    .where("font_id", "=", fontId)
    .where("name", "=", file)
    .executeTakeFirst();
  return row ? { type: "font/woff2", body: new Uint8Array(row.data) } : null;
}

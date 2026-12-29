import type { CompanyScope, SalesChannel } from "@foodcost/db";
import { InputError } from "@foodcost/db";
import { refuseUnknownFonts } from "./added-fonts.ts";
import { cleanLayout, EMPTY_LAYOUT, readLayout, type Layout } from "./boxes.ts";
import { LOGO_MAX_BYTES, SLIDES_TOTAL_MAX_BYTES } from "./limits.ts";
import { cleanLook, readLook, type MenuLook } from "./look.ts";
import { cleanEntries, cleanOutside, type Outside, type ScheduleEntry } from "./schedule.ts";
import { pictureSize } from "./size.ts";
import { menuPictureBytes, prepareUpload, slideBytes, type Prepared } from "./slides.ts";
import { sniffPicture } from "./sniff.ts";

/*
 * Built menus (ADR 0029, phase 6): named menus with a look, week schedules that pick one, and the business's one logo. This file only
 * stores and checks; what a menu holds (dishes, prices) comes from the live menu in @foodcost/kitchen, so a price change shows by itself.
 * A menu is one of two kinds: `built` (laid out from its look) or `picture` (the owner's artwork with boxes on it, `boxes.ts`).
 */
export const MENU_KINDS = ["built", "picture"] as const;
export type MenuKind = (typeof MENU_KINDS)[number];
export interface BuiltMenu {
  id: string;
  name: string;
  channel: SalesChannel;
  /** Names of the categories shown, in order; empty = all of the live menu. */
  categories: string[];
  look: MenuLook;
  kind: MenuKind;
  /** A picture menu's artwork: the image's id and its size in pixels; null for a built menu and until one is uploaded. */
  picture: { imageId: string; width: number; height: number } | null;
  /** A picture menu's boxes and how it is shown; empty for a built menu. */
  layout: Layout;
  /** True when the layout from before the last save that changed it is kept, so it can be put back. */
  canPutBack: boolean;
  /** A built menu's dishes in the order shown; null = every live dish of `categories`, by name. */
  dishIds: string[] | null;
}
export interface Schedule {
  id: string;
  name: string;
  entries: ScheduleEntry[];
  outside: Outside;
}

const CHANNELS: readonly SalesChannel[] = ["dine_in", "takeaway", "delivery"];
const LOGO_KEY = "menus.logo";
const MAX_MENUS = 20;

function list(text: string): string[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}
const COLUMNS = [
  "id",
  "name",
  "channel",
  "categories",
  "look",
  "kind",
  "image_id",
  "picture_w",
  "picture_h",
  "layout",
  "layout_before",
  "dish_ids",
] as const;
const toMenu = (r: {
  id: string;
  name: string;
  channel: string;
  categories: string;
  look: string;
  kind: string;
  image_id: string | null;
  picture_w: number | null;
  picture_h: number | null;
  layout: string;
  layout_before: string | null;
  dish_ids: string | null;
}): BuiltMenu => {
  const kind: MenuKind = r.kind === "picture" ? "picture" : "built";
  return {
    id: r.id,
    name: r.name,
    channel: CHANNELS.find((c) => c === r.channel) ?? "dine_in",
    categories: list(r.categories),
    look: readLook(r.look),
    kind,
    picture:
      kind === "picture" && r.image_id && r.picture_w && r.picture_h
        ? { imageId: r.image_id, width: Number(r.picture_w), height: Number(r.picture_h) }
        : null,
    layout: kind === "picture" ? readLayout(r.layout) : EMPTY_LAYOUT,
    canPutBack: kind === "picture" && r.layout_before != null,
    dishIds: kind === "built" && r.dish_ids != null ? list(r.dish_ids) : null,
  };
};

export async function listMenus(scope: CompanyScope): Promise<BuiltMenu[]> {
  const rows = await scope.selectFrom("menus").select(COLUMNS).orderBy("name").orderBy("created_at").execute();
  return rows.map(toMenu);
}
export async function getMenu(scope: CompanyScope, id: string): Promise<BuiltMenu | null> {
  const r = await scope.selectFrom("menus").select(COLUMNS).where("id", "=", id).executeTakeFirst();
  return r ? toMenu(r) : null;
}

function cleanName(v: unknown): string {
  const name = typeof v === "string" ? v.trim() : "";
  if (!name || name.length > 60) throw new InputError("Give the menu a name of 1 to 60 characters.", "name");
  return name;
}
function cleanCategories(v: unknown): string[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new InputError("Choose categories from the list.", "categories");
  return [...new Set(v.map((c) => String(c).trim()).filter(Boolean))].slice(0, 30).map((c) => c.slice(0, 60));
}

export interface MenuInput {
  name?: unknown;
  channel?: unknown;
  categories?: unknown;
  look?: unknown;
  /** Only when a menu is made: `built` (the default) or `picture`. A menu keeps its kind. */
  kind?: unknown;
  /** A picture menu's boxes and how it is shown. */
  layout?: unknown;
  /** A built menu's dishes in order, or null to show every live dish of its categories again. Left out = unchanged. */
  dishIds?: unknown;
}

function cleanDishIds(v: unknown): string[] {
  if (!Array.isArray(v)) throw new InputError("Choose dishes from the list.", "dishIds");
  return [...new Set(v.map((d) => (typeof d === "string" ? d : "")).filter(Boolean))].slice(0, 300);
}

/**
 * A menu as the owner has typed it, checked and tidied but not saved: the back office previews it. With `itemIds`, a box of a picture
 * menu that names a dish the business does not have is refused.
 */
export function draftMenu(input: MenuInput, before?: BuiltMenu, itemIds?: ReadonlySet<string>): BuiltMenu {
  const channel = input.channel == null ? (before?.channel ?? "dine_in") : CHANNELS.find((c) => c === input.channel);
  if (!channel) throw new InputError("Choose dine in, takeaway or delivery.", "channel");
  const kind = before ? before.kind : input.kind == null ? "built" : MENU_KINDS.find((k) => k === input.kind);
  if (!kind) throw new InputError("Choose a built menu or a picture menu.", "kind");
  if (before && input.kind != null && input.kind !== before.kind)
    throw new InputError("A menu keeps its kind. Make a new menu for the other kind.", "kind");
  if (kind === "built" && input.layout != null) throw new InputError("Only a picture menu has boxes.", "boxes");
  if (kind === "picture" && input.dishIds != null) throw new InputError("Only a built menu has a list of dishes.", "dishIds");
  return {
    kind,
    picture: before?.picture ?? null,
    layout:
      kind === "picture" && input.layout != null ? cleanLayout(input.layout, before?.layout, itemIds) : (before?.layout ?? EMPTY_LAYOUT),
    canPutBack: before?.canPutBack ?? false,
    dishIds:
      kind === "picture"
        ? null
        : input.dishIds === undefined
          ? (before?.dishIds ?? null)
          : input.dishIds === null
            ? null
            : cleanDishIds(input.dishIds),
    id: before?.id ?? "",
    name: input.name === undefined && before ? before.name : cleanName(input.name ?? "Preview"),
    channel,
    categories: input.categories === undefined && before ? before.categories : cleanCategories(input.categories),
    look: cleanLook(input.look, before?.look),
  };
}

export async function saveMenu(scope: CompanyScope, id: string | null, input: MenuInput, now: number = Date.now()): Promise<BuiltMenu> {
  const before = id ? await getMenu(scope, id) : null;
  if (id && !before) throw new InputError("That menu isn't here any more.", "menu");
  if (!before && (await scope.selectFrom("menus").select("id").execute()).length >= MAX_MENUS)
    throw new InputError(`A business has at most ${MAX_MENUS} menus. Remove one you no longer use first.`, "name", {
      key: "A business has at most {{MAX_MENUS}} menus. Remove one you no longer use first.",
      values: { MAX_MENUS },
    });
  // Boxes name dishes by id; one that names a dish of nobody, or of another business, is refused. An archived dish is still the business's own.
  const itemIds =
    input.layout != null || (input.dishIds != null && input.dishIds !== undefined)
      ? new Set((await scope.selectFrom("menu_items").select("id").execute()).map((m) => m.id))
      : undefined;
  const menu = { ...draftMenu(input, before ?? undefined, itemIds), id: id ?? crypto.randomUUID() };
  // A dish the business does not have (or that belongs to another business) is refused; an archived one is still its own.
  if (input.dishIds != null && menu.dishIds && itemIds && menu.dishIds.some((d) => !itemIds.has(d)))
    throw new InputError("One of those dishes isn't on your menu.", "dishIds");
  // The pure checks only know what a font id looks like; whether the business has the font is asked here.
  await refuseUnknownFonts(scope, [menu.look.headingFont], "headingFont");
  await refuseUnknownFonts(scope, [menu.look.bodyFont], "bodyFont");
  await refuseUnknownFonts(
    scope,
    menu.layout.boxes.map((b) => b.font),
    "boxes",
  );
  const layout = JSON.stringify(menu.kind === "picture" ? menu.layout : {});
  const row = {
    name: menu.name,
    channel: menu.channel,
    categories: JSON.stringify(menu.categories),
    look: JSON.stringify(menu.look),
    layout,
    dish_ids: menu.dishIds ? JSON.stringify(menu.dishIds) : null,
    updated_at: now,
  };
  // A save that changes a picture menu's layout keeps the one before it, so it can be put back once.
  const was = before && before.kind === "picture" ? JSON.stringify(before.layout) : null;
  if (before && was !== null && was !== layout) {
    await scope
      .updateTable("menus")
      .set({ ...row, layout_before: was })
      .where("id", "=", menu.id)
      .execute();
    menu.canPutBack = true;
  } else if (before) await scope.updateTable("menus").set(row).where("id", "=", menu.id).execute();
  else await scope.insertInto("menus", { id: menu.id, ...row, kind: menu.kind, created_at: now }).execute();
  return menu;
}

/**
 * Puts back the layout a picture menu had before its last save that changed it. The two change places, so putting back can itself be
 * put back. Boxes of the older layout whose dish is gone since stay and show nothing, as any such box does.
 */
export async function putBackLayout(scope: CompanyScope, id: string, now: number = Date.now()): Promise<BuiltMenu> {
  const row = await scope.selectFrom("menus").select(["kind", "layout", "layout_before"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That menu isn't here any more.", "menu");
  if (row.kind !== "picture" || row.layout_before == null)
    throw new InputError("There is no earlier layout to put back. One is kept from the next save that changes the boxes.", "boxes");
  await scope
    .updateTable("menus")
    .set({ layout: row.layout_before, layout_before: row.layout, updated_at: now })
    .where("id", "=", id)
    .execute();
  return (await getMenu(scope, id))!;
}

/** One page of an upload as a picture menu's artwork: a PNG, JPG or WebP as it is, or the chosen page of a PDF. No database. */
export async function prepareMenuPicture(bytes: Uint8Array, page: number = 1): Promise<{ picture: Prepared; pages: number }> {
  const pictures = await prepareUpload(bytes);
  if (!Number.isInteger(page) || page < 1 || page > pictures.length)
    throw new InputError(
      pictures.length === 1
        ? "That file has one page."
        : `That file has ${pictures.length} pages. Choose a page from 1 to ${pictures.length}.`,
      "page",
    );
  return { picture: pictures[page - 1]!, pages: pictures.length };
}

/**
 * Sets or replaces the artwork of a picture menu. The boxes stay: they are fractions of the picture, so a new season's artwork with the
 * same layout needs no new placing. The old picture is deleted. Counts in the business's total for pictures on screens.
 */
export async function setMenuPicture(
  scope: CompanyScope,
  id: string,
  picture: Prepared,
  opts: { userId: string | null; now?: number; /** Tests only: a smaller business total. */ totalMax?: number },
): Promise<BuiltMenu> {
  const menu = await getMenu(scope, id);
  if (!menu) throw new InputError("That menu isn't here any more.", "menu");
  if (menu.kind !== "picture") throw new InputError("Only a picture menu has a picture. Make a picture menu first.", "menu");
  const size = pictureSize(picture.bytes, picture.mime);
  if (!size) throw new InputError("That picture can't be read. Save it again as a PNG or JPG and try once more.", "file");
  const totalMax = opts.totalMax ?? SLIDES_TOTAL_MAX_BYTES;
  const old = menu.picture
    ? Number((await scope.selectFrom("images").select("size").where("id", "=", menu.picture.imageId).executeTakeFirst())?.size ?? 0)
    : 0;
  if ((await slideBytes(scope)) + (await menuPictureBytes(scope)) - old + picture.bytes.length > totalMax)
    throw new InputError(
      `Pictures on screens may take ${totalMax / 1024 / 1024} MB together. Remove some you no longer show first.`,
      "file",
      {
        key: "Pictures on screens may take {{v1}} MB together. Remove some you no longer show first.",
        values: { v1: totalMax / 1024 / 1024 },
      },
    );
  const now = opts.now ?? Date.now();
  const imageId = crypto.randomUUID();
  await scope
    .insertInto("images", {
      id: imageId,
      mime: picture.mime,
      size: picture.bytes.length,
      data: picture.bytes,
      created_by: opts.userId,
      created_at: now,
    })
    .execute();
  await scope
    .updateTable("menus")
    .set({ image_id: imageId, picture_w: size.width, picture_h: size.height, updated_at: now })
    .where("id", "=", id)
    .execute();
  if (menu.picture) await scope.deleteFrom("images").where("id", "=", menu.picture.imageId).execute();
  return { ...menu, picture: { imageId, ...size } };
}

/** The artwork of a picture menu, by the menu (back office) or by the picture's own id (a screen, whose answer names it). */
export async function menuPicture(
  scope: CompanyScope,
  by: { menuId: string } | { imageId: string },
): Promise<{ mime: string; data: Uint8Array } | null> {
  let q = scope.selectFrom("menus").innerJoin("images", "images.id", "menus.image_id").select(["images.mime", "images.data"]);
  q = "menuId" in by ? q.where("menus.id", "=", by.menuId) : q.where("menus.image_id", "=", by.imageId);
  const r = await q.executeTakeFirst();
  return r ? { mime: r.mime, data: new Uint8Array(r.data) } : null;
}

/** Who names a menu: screens (their config) and schedules. A menu in use is not removed; the message says where. */
export async function menuUsedBy(scope: CompanyScope, id: string): Promise<string[]> {
  const used: string[] = [];
  for (const d of await scope.selectFrom("devices").select(["name", "config"]).where("revoked_at", "is", null).execute()) {
    const config = JSON.parse(d.config || "{}") as { menuId?: unknown; menuIds?: unknown };
    if (config.menuId === id || (Array.isArray(config.menuIds) && config.menuIds.includes(id))) used.push(`the screen "${d.name}"`);
  }
  for (const s of await listSchedules(scope))
    if (s.entries.some((e) => e.menuId === id) || s.outside.menuId === id) used.push(`the schedule "${s.name}"`);
  return used;
}

export async function removeMenu(scope: CompanyScope, id: string): Promise<boolean> {
  const used = await menuUsedBy(scope, id);
  if (used.length)
    throw new InputError(`That menu is still used by ${used.join(" and ")}. Change those first.`, "menu", {
      key: "That menu is still used by {{v1}}. Change those first.",
      values: { v1: used.join(" and ") },
    });
  const menu = await getMenu(scope, id);
  const done = await scope.deleteFrom("menus").where("id", "=", id).executeTakeFirst();
  if (menu?.picture) await scope.deleteFrom("images").where("id", "=", menu.picture.imageId).execute();
  return Number(done.numDeletedRows) > 0;
}

const toSchedule = (r: { id: string; name: string; entries: string; outside: string }): Schedule => {
  let entries: ScheduleEntry[] = [];
  let outside: Outside = { kind: "nothing", notice: "" };
  try {
    entries = JSON.parse(r.entries) as ScheduleEntry[];
    outside = cleanOutside(JSON.parse(r.outside));
  } catch {
    /* an unreadable row shows nothing, never an error on a screen */
  }
  return { id: r.id, name: r.name, entries: Array.isArray(entries) ? entries : [], outside };
};

export async function listSchedules(scope: CompanyScope): Promise<Schedule[]> {
  return (await scope.selectFrom("menu_schedules").select(["id", "name", "entries", "outside"]).orderBy("name").execute()).map(toSchedule);
}
export async function getSchedule(scope: CompanyScope, id: string): Promise<Schedule | null> {
  const r = await scope.selectFrom("menu_schedules").select(["id", "name", "entries", "outside"]).where("id", "=", id).executeTakeFirst();
  return r ? toSchedule(r) : null;
}

export async function saveSchedule(
  scope: CompanyScope,
  id: string | null,
  input: { name?: unknown; entries?: unknown; outside?: unknown },
  now: number = Date.now(),
): Promise<Schedule> {
  const before = id ? await getSchedule(scope, id) : null;
  if (id && !before) throw new InputError("That schedule isn't here any more.", "schedule");
  const menuIds = new Set((await scope.selectFrom("menus").select("id").execute()).map((m) => m.id));
  const s: Schedule = {
    id: id ?? crypto.randomUUID(),
    name: input.name === undefined && before ? before.name : cleanName(input.name),
    entries: input.entries === undefined && before ? before.entries : cleanEntries(input.entries, menuIds),
    outside: input.outside === undefined && before ? before.outside : cleanOutside(input.outside, menuIds),
  };
  // The picture is the upload's to set: a save keeps it while the schedule still shows a picture, and deletes it when it no longer does.
  const kept = before?.outside.picture;
  if (kept && input.outside !== undefined) {
    if (s.outside.kind === "picture") s.outside = { ...s.outside, picture: kept };
    else await scope.deleteFrom("images").where("id", "=", kept.imageId).execute();
  }
  const row = { name: s.name, entries: JSON.stringify(s.entries), outside: JSON.stringify(s.outside), updated_at: now };
  if (before) await scope.updateTable("menu_schedules").set(row).where("id", "=", s.id).execute();
  else await scope.insertInto("menu_schedules", { id: s.id, ...row, created_at: now }).execute();
  return s;
}

export async function removeSchedule(scope: CompanyScope, id: string): Promise<boolean> {
  for (const d of await scope.selectFrom("devices").select(["name", "config"]).where("revoked_at", "is", null).execute())
    if ((JSON.parse(d.config || "{}") as { scheduleId?: unknown }).scheduleId === id)
      throw new InputError(`That schedule is still used by the screen "${d.name}". Change the screen first.`, "schedule", {
        key: 'That schedule is still used by the screen "{{name}}". Change the screen first.',
        values: { name: d.name },
      });
  const picture = (await getSchedule(scope, id))?.outside.picture;
  const done = await scope.deleteFrom("menu_schedules").where("id", "=", id).executeTakeFirst();
  if (picture) await scope.deleteFrom("images").where("id", "=", picture.imageId).execute();
  return Number(done.numDeletedRows) > 0;
}

/**
 * Sets or replaces the picture a schedule shows when nothing is scheduled, and makes that its choice. The old picture is deleted. Counts
 * in the business's total for pictures on screens.
 */
export async function setSchedulePicture(
  scope: CompanyScope,
  id: string,
  picture: Prepared,
  opts: { userId: string | null; now?: number; /** Tests only: a smaller business total. */ totalMax?: number },
): Promise<Schedule> {
  const schedule = await getSchedule(scope, id);
  if (!schedule) throw new InputError("That schedule isn't here any more.", "schedule");
  const size = pictureSize(picture.bytes, picture.mime);
  if (!size) throw new InputError("That picture can't be read. Save it again as a PNG or JPG and try once more.", "file");
  const totalMax = opts.totalMax ?? SLIDES_TOTAL_MAX_BYTES;
  const before = schedule.outside.picture;
  const old = before
    ? Number((await scope.selectFrom("images").select("size").where("id", "=", before.imageId).executeTakeFirst())?.size ?? 0)
    : 0;
  if ((await slideBytes(scope)) + (await menuPictureBytes(scope)) - old + picture.bytes.length > totalMax)
    throw new InputError(
      `Pictures on screens may take ${totalMax / 1024 / 1024} MB together. Remove some you no longer show first.`,
      "file",
      {
        key: "Pictures on screens may take {{v1}} MB together. Remove some you no longer show first.",
        values: { v1: totalMax / 1024 / 1024 },
      },
    );
  const now = opts.now ?? Date.now();
  const imageId = crypto.randomUUID();
  await scope
    .insertInto("images", {
      id: imageId,
      mime: picture.mime,
      size: picture.bytes.length,
      data: picture.bytes,
      created_by: opts.userId,
      created_at: now,
    })
    .execute();
  const { menuId } = schedule.outside;
  const outside: Outside = { kind: "picture", notice: "", ...(menuId ? { menuId } : {}), picture: { imageId, ...size } };
  await scope
    .updateTable("menu_schedules")
    .set({ outside: JSON.stringify(outside), updated_at: now })
    .where("id", "=", id)
    .execute();
  if (before) await scope.deleteFrom("images").where("id", "=", before.imageId).execute();
  return { ...schedule, outside };
}

/** A schedule's picture, by the schedule (back office) or by the picture's own id (a screen, whose answer names it). */
export async function schedulePicture(
  scope: CompanyScope,
  by: { scheduleId: string } | { imageId: string },
): Promise<{ mime: string; data: Uint8Array } | null> {
  const imageId =
    "scheduleId" in by
      ? (await getSchedule(scope, by.scheduleId))?.outside.picture?.imageId
      : (await listSchedules(scope)).find((s) => s.outside.picture?.imageId === by.imageId)?.outside.picture?.imageId;
  if (!imageId) return null;
  const r = await scope.selectFrom("images").select(["mime", "data"]).where("id", "=", imageId).executeTakeFirst();
  return r ? { mime: r.mime, data: new Uint8Array(r.data) } : null;
}

/** The business's logo: one picture, PNG or JPG, kept in `images`. Returns the new image id. */
export async function setLogo(scope: CompanyScope, bytes: Uint8Array, userId: string | null, now: number = Date.now()): Promise<string> {
  const kind = sniffPicture(bytes);
  if (kind !== "image/png" && kind !== "image/jpeg") throw new InputError("The logo has to be a PNG or JPG picture.", "file");
  if (bytes.length > LOGO_MAX_BYTES)
    throw new InputError(`That logo is too large. The limit is ${LOGO_MAX_BYTES / 1024 / 1024} MB.`, "file", {
      key: "That logo is too large. The limit is {{v1}} MB.",
      values: { v1: LOGO_MAX_BYTES / 1024 / 1024 },
    });
  const id = crypto.randomUUID();
  await scope.insertInto("images", { id, mime: kind, size: bytes.length, data: bytes, created_by: userId, created_at: now }).execute();
  await scope
    .insertInto("company_settings", { key: LOGO_KEY, value: id, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: id, updated_at: now }))
    .execute();
  return id;
}
export async function removeLogo(scope: CompanyScope): Promise<void> {
  await scope.deleteFrom("company_settings").where("key", "=", LOGO_KEY).execute();
}
export async function logoId(scope: CompanyScope): Promise<string | null> {
  const r = await scope.selectFrom("company_settings").select("value").where("key", "=", LOGO_KEY).executeTakeFirst();
  return r?.value ?? null;
}
export async function logoPicture(scope: CompanyScope): Promise<{ mime: string; data: Uint8Array } | null> {
  const id = await logoId(scope);
  if (!id) return null;
  const r = await scope.selectFrom("images").select(["mime", "data"]).where("id", "=", id).executeTakeFirst();
  return r ? { mime: r.mime, data: new Uint8Array(r.data) } : null;
}

import type { CompanyScope, SalesChannel } from "@foodcost/db";
import { InputError } from "@foodcost/db";
import { LOGO_MAX_BYTES } from "./limits.ts";
import { cleanLook, readLook, type MenuLook } from "./look.ts";
import { cleanEntries, cleanOutside, type Outside, type ScheduleEntry } from "./schedule.ts";
import { sniffPicture } from "./sniff.ts";

/*
 * Built menus (ADR 0029, phase 6): named menus with a look, week schedules that pick one, and the business's one logo. This file only
 * stores and checks; what a menu holds (dishes, prices) comes from the live menu in @foodcost/kitchen, so a price change shows by itself.
 */
export interface BuiltMenu {
  id: string;
  name: string;
  channel: SalesChannel;
  /** Names of the categories shown, in order; empty = all of the live menu. */
  categories: string[];
  look: MenuLook;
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
const toMenu = (r: { id: string; name: string; channel: string; categories: string; look: string }): BuiltMenu => ({
  id: r.id,
  name: r.name,
  channel: CHANNELS.find((c) => c === r.channel) ?? "dine_in",
  categories: list(r.categories),
  look: readLook(r.look),
});

export async function listMenus(scope: CompanyScope): Promise<BuiltMenu[]> {
  const rows = await scope
    .selectFrom("menus")
    .select(["id", "name", "channel", "categories", "look"])
    .orderBy("name")
    .orderBy("created_at")
    .execute();
  return rows.map(toMenu);
}
export async function getMenu(scope: CompanyScope, id: string): Promise<BuiltMenu | null> {
  const r = await scope.selectFrom("menus").select(["id", "name", "channel", "categories", "look"]).where("id", "=", id).executeTakeFirst();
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
}

/** A menu as the owner has typed it, checked and tidied but not saved: the back office previews it. */
export function draftMenu(input: MenuInput, before?: BuiltMenu): BuiltMenu {
  const channel = input.channel == null ? (before?.channel ?? "dine_in") : CHANNELS.find((c) => c === input.channel);
  if (!channel) throw new InputError("Choose dine in, takeaway or delivery.", "channel");
  return {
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
    throw new InputError(`A business has at most ${MAX_MENUS} menus. Remove one you no longer use first.`, "name");
  const menu = { ...draftMenu(input, before ?? undefined), id: id ?? crypto.randomUUID() };
  const row = {
    name: menu.name,
    channel: menu.channel,
    categories: JSON.stringify(menu.categories),
    look: JSON.stringify(menu.look),
    updated_at: now,
  };
  if (before) await scope.updateTable("menus").set(row).where("id", "=", menu.id).execute();
  else await scope.insertInto("menus", { id: menu.id, ...row, created_at: now }).execute();
  return menu;
}

/** Who names a menu: screens (their config) and schedules. A menu in use is not removed; the message says where. */
export async function menuUsedBy(scope: CompanyScope, id: string): Promise<string[]> {
  const used: string[] = [];
  for (const d of await scope.selectFrom("devices").select(["name", "config"]).where("revoked_at", "is", null).execute())
    if ((JSON.parse(d.config || "{}") as { menuId?: unknown }).menuId === id) used.push(`the screen "${d.name}"`);
  for (const s of await listSchedules(scope)) if (s.entries.some((e) => e.menuId === id)) used.push(`the schedule "${s.name}"`);
  return used;
}

export async function removeMenu(scope: CompanyScope, id: string): Promise<boolean> {
  const used = await menuUsedBy(scope, id);
  if (used.length) throw new InputError(`That menu is still used by ${used.join(" and ")}. Change those first.`, "menu");
  const done = await scope.deleteFrom("menus").where("id", "=", id).executeTakeFirst();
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
    outside: input.outside === undefined && before ? before.outside : cleanOutside(input.outside),
  };
  const row = { name: s.name, entries: JSON.stringify(s.entries), outside: JSON.stringify(s.outside), updated_at: now };
  if (before) await scope.updateTable("menu_schedules").set(row).where("id", "=", s.id).execute();
  else await scope.insertInto("menu_schedules", { id: s.id, ...row, created_at: now }).execute();
  return s;
}

export async function removeSchedule(scope: CompanyScope, id: string): Promise<boolean> {
  for (const d of await scope.selectFrom("devices").select(["name", "config"]).where("revoked_at", "is", null).execute())
    if ((JSON.parse(d.config || "{}") as { scheduleId?: unknown }).scheduleId === id)
      throw new InputError(`That schedule is still used by the screen "${d.name}". Change the screen first.`, "schedule");
  const done = await scope.deleteFrom("menu_schedules").where("id", "=", id).executeTakeFirst();
  return Number(done.numDeletedRows) > 0;
}

/** The business's logo: one picture, PNG or JPG, kept in `images`. Returns the new image id. */
export async function setLogo(scope: CompanyScope, bytes: Uint8Array, userId: string | null, now: number = Date.now()): Promise<string> {
  const kind = sniffPicture(bytes);
  if (kind !== "image/png" && kind !== "image/jpeg") throw new InputError("The logo has to be a PNG or JPG picture.", "file");
  if (bytes.length > LOGO_MAX_BYTES)
    throw new InputError(`That logo is too large. The limit is ${LOGO_MAX_BYTES / 1024 / 1024} MB.`, "file");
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

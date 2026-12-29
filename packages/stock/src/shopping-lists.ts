import { InputError, type CompanyScope } from "@foodcost/db";
import { shoppingList, type ShoppingDish, type ShoppingLine } from "./shopping.ts";
import { recordUsage } from "./usage.ts";

/*
 * Saved shopping lists (John, 29 Dec, meal planner phase 4). A list is made from a week of the meal plan by a button, once per press, and kept: the
 * lines as they were worked out, a note on the list and on each line, and for each line how much has really been bought. Ticking a line, or changing
 * its amount, puts the difference into stock at once as a delivery (an amount lowered again takes the difference back out as a correction), so the
 * stock and the list never disagree and a second shopper sees the first one's ticks. Plain statements, no change history: what was bought is in the
 * stock events. The list never orders anything and never changes the meal plan.
 */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
export const LISTS_MAX = 60;
export const LIST_NOTE_MAX = 500;
export const BOUGHT_MAX = 1_000_000;

export interface ListLine {
  id: string;
  ingredientId: string;
  name: string;
  vendorName: string;
  groupName: string;
  unit: string;
  need: number;
  packs: string;
  step: number;
  bought: number;
  note: string | null;
}
export interface ListSummary {
  id: string;
  siteId: string;
  from: string;
  status: "open" | "done";
  note: string | null;
  lines: number;
  ticked: number;
  createdAt: number;
}
export interface ShoppingListView extends ListSummary {
  locationId: string | null;
  items: ListLine[];
}

const cleanNote = (raw: unknown, field: string, max: number): string | null => {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw new InputError("Write the note as text.", field);
  const note = raw.trim().replace(/[ \t]+/g, " ");
  if (note.length > max) throw new InputError(`A note is at most ${max} characters.`, field);
  return note || null;
};

const packText = (l: ShoppingLine) => l.picks.map((p) => `${p.packs} x ${p.packLabel}`).join(", ");
const stepOf = (l: ShoppingLine) =>
  l.picks.length === 1 && l.picks[0]!.packUnit === l.unit && l.picks[0]!.packQty > 0 ? l.picks[0]!.packQty : 1;

async function head(scope: CompanyScope, id: string) {
  const row = await scope.selectFrom("shopping_lists").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That shopping list is not here any more.");
  return row;
}
const lineOut = (r: {
  id: string;
  ingredient_id: string;
  name: string;
  vendor_name: string;
  group_name: string;
  unit: string;
  need: number;
  pack_text: string;
  step: number;
  bought: number;
  note: string | null;
}): ListLine => ({
  id: r.id,
  ingredientId: r.ingredient_id,
  name: r.name,
  vendorName: r.vendor_name,
  groupName: r.group_name,
  unit: r.unit,
  need: r.need,
  packs: r.pack_text,
  step: r.step,
  bought: r.bought,
  note: r.note,
});

/** The lists of a site, newest first. */
export async function listShoppingLists(scope: CompanyScope, siteId: string): Promise<ListSummary[]> {
  const rows = await scope
    .selectFrom("shopping_lists")
    .selectAll()
    .where("site_id", "=", siteId)
    .orderBy("created_at", "desc")
    .limit(LISTS_MAX)
    .execute();
  if (!rows.length) return [];
  const lines = await scope
    .selectFrom("shopping_list_lines")
    .select(["list_id", "bought"])
    .where(
      "list_id",
      "in",
      rows.map((r) => r.id),
    )
    .execute();
  return rows.map((r) => {
    const mine = lines.filter((l) => l.list_id === r.id);
    return {
      id: r.id,
      siteId: r.site_id,
      from: r.from_day,
      status: r.status === "done" ? "done" : "open",
      note: r.note,
      lines: mine.length,
      ticked: mine.filter((l) => l.bought > 0).length,
      createdAt: r.created_at,
    };
  });
}

export async function getShoppingList(scope: CompanyScope, id: string): Promise<ShoppingListView> {
  const h = await head(scope, id);
  const lines = await scope.selectFrom("shopping_list_lines").selectAll().where("list_id", "=", id).orderBy("position").execute();
  return {
    id: h.id,
    siteId: h.site_id,
    from: h.from_day,
    status: h.status === "done" ? "done" : "open",
    note: h.note,
    lines: lines.length,
    ticked: lines.filter((l) => l.bought > 0).length,
    createdAt: h.created_at,
    locationId: h.location_id,
    items: lines.map(lineOut),
  };
}

/** Makes a list from what the dishes need (only what is left to buy). Nothing to buy is refused, so no empty list is kept. */
export async function createShoppingList(
  scope: CompanyScope,
  input: { siteId: string; from: string; dishes: ShoppingDish[]; userId: string | null; note?: unknown; locationId?: string | null },
): Promise<string> {
  const note = cleanNote(input.note, "note", LIST_NOTE_MAX);
  const open = await scope.selectFrom("shopping_lists").select("id").where("site_id", "=", input.siteId).execute();
  if (open.length >= LISTS_MAX) throw new InputError(`At most ${LISTS_MAX} shopping lists are kept per site: delete an old one first.`);
  const found = await shoppingList(scope, { siteId: input.siteId, dishes: input.dishes });
  const lines = found.lines.filter((l) => l.need > 0 || l.other.length);
  const buy = lines.filter((l) => l.need > 0);
  if (!buy.length) throw new InputError("Nothing to buy for this week: the stock already covers it.");
  if (input.locationId) {
    const here = await scope
      .selectFrom("stock_locations")
      .select("id")
      .where("id", "=", input.locationId)
      .where("site_id", "=", input.siteId)
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!here) throw new InputError("That place doesn't exist at this site.", "locationId");
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  await scope
    .insertInto("shopping_lists", {
      id,
      site_id: input.siteId,
      from_day: input.from,
      note,
      location_id: input.locationId ?? null,
      status: "open",
      created_at: now,
      created_by: input.userId,
      done_at: null,
    })
    .execute();
  for (const [position, l] of buy.entries())
    await scope
      .insertInto("shopping_list_lines", {
        id: crypto.randomUUID(),
        list_id: id,
        ingredient_id: l.ingredientId,
        name: l.name,
        vendor_name: l.vendorName,
        group_name: l.groupName,
        unit: l.unit,
        need: l.need,
        pack_text: packText(l),
        step: stepOf(l),
        bought: 0,
        note: null,
        position,
        updated_at: now,
      })
      .execute();
  return id;
}

/** The note of the list, the place bought stock is put, and whether the trip is done (a done list can be opened again). */
export async function changeShoppingList(
  scope: CompanyScope,
  id: string,
  input: { note?: unknown; locationId?: unknown; status?: unknown },
): Promise<void> {
  const h = await head(scope, id);
  const set: { note?: string | null; location_id?: string | null; status?: string; done_at?: number | null } = {};
  if ("note" in input) set.note = cleanNote(input.note, "note", LIST_NOTE_MAX);
  if ("locationId" in input) {
    const loc = input.locationId == null || input.locationId === "" ? null : String(input.locationId);
    if (loc) {
      const here = await scope
        .selectFrom("stock_locations")
        .select("id")
        .where("id", "=", loc)
        .where("site_id", "=", h.site_id)
        .where("archived_at", "is", null)
        .executeTakeFirst();
      if (!here) throw new InputError("That place doesn't exist at this site.", "locationId");
    }
    set.location_id = loc;
  }
  if ("status" in input) {
    if (input.status !== "open" && input.status !== "done") throw new InputError("A list is open or done.", "status");
    set.status = input.status;
    set.done_at = input.status === "done" ? Date.now() : null;
  }
  if (Object.keys(set).length) await scope.updateTable("shopping_lists").set(set).where("id", "=", id).execute();
}

/** Deletes a list. What was bought stays in stock: the stock events are the record. */
export async function removeShoppingList(scope: CompanyScope, id: string): Promise<void> {
  await head(scope, id);
  await scope.deleteFrom("shopping_lists").where("id", "=", id).execute();
}

export async function noteLine(scope: CompanyScope, id: string, lineId: string, note: unknown): Promise<void> {
  const l = await scope
    .selectFrom("shopping_list_lines")
    .select("id")
    .where("id", "=", lineId)
    .where("list_id", "=", id)
    .executeTakeFirst();
  if (!l) throw new InputError("That line is not on this list.");
  await scope
    .updateTable("shopping_list_lines")
    .set({ note: cleanNote(note, "note", 200), updated_at: Date.now() })
    .where("id", "=", lineId)
    .execute();
}

/**
 * Sets how much of a line has been bought. The difference from what was there goes into stock at once: more is a delivery, less takes the difference
 * back out as a correction. The amount is absolute, so a tap that is sent twice changes nothing the second time, and two shoppers at once end on the
 * last amount with stock matching it. `stock` false (the stock part is off) records the amount and moves nothing.
 */
export async function setBought(
  scope: CompanyScope,
  id: string,
  lineId: string,
  input: { bought: unknown; eventId?: string | null; userId: string | null; stock: boolean },
): Promise<{ line: ListLine; notInStock: boolean }> {
  const n =
    typeof input.bought === "number" ? input.bought : typeof input.bought === "string" && input.bought.trim() ? Number(input.bought) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > BOUGHT_MAX) throw new InputError("The amount bought is a number from 0 up.", "bought");
  if (input.eventId != null && !ID.test(input.eventId)) throw new InputError("The event id is not valid.", "eventId");
  await scope.lock(`shoplist:${id}`);
  const list = await head(scope, id);
  const line = await scope
    .selectFrom("shopping_list_lines")
    .selectAll()
    .where("id", "=", lineId)
    .where("list_id", "=", id)
    .executeTakeFirst();
  if (!line) throw new InputError("That line is not on this list.");
  const bought = r4(n);
  const delta = r4(bought - line.bought);
  let notInStock = false;
  if (delta !== 0 && input.stock) {
    const common = {
      ingredientId: line.ingredient_id,
      qty: Math.abs(delta),
      unit: line.unit,
      siteId: list.site_id,
      locationId: list.location_id,
      userId: input.userId,
      note: "Shopping list",
      eventId: input.eventId ?? crypto.randomUUID(),
    };
    const r = await recordUsage(scope, delta > 0 ? { kind: "received", ...common } : { kind: "wasted", shoppingFix: true, ...common });
    if (r.duplicate) return { line: lineOut(line), notInStock: false };
    notInStock = r.skipped.some((s) => s.reason === "not_tracked" || s.reason === "units_differ");
  }
  await scope.updateTable("shopping_list_lines").set({ bought, updated_at: Date.now() }).where("id", "=", lineId).execute();
  return { line: lineOut({ ...line, bought }), notInStock };
}

/**
 * Works the list out again from the plan. A line nobody has bought any of takes the new amount, or goes when nothing is needed any more; a line with
 * something bought is left alone; a thing the plan now needs and the list lacks is added at the end. `dryRun` only says how many lines would change.
 */
export async function refreshShoppingList(
  scope: CompanyScope,
  id: string,
  input: { dishes: ShoppingDish[]; dryRun?: boolean },
): Promise<{ added: number; changed: number; removed: number }> {
  await scope.lock(`shoplist:${id}`);
  const list = await head(scope, id);
  const found = await shoppingList(scope, { siteId: list.site_id, dishes: input.dishes });
  const want = new Map(found.lines.filter((l) => l.need > 0).map((l) => [l.ingredientId, l]));
  const lines = await scope.selectFrom("shopping_list_lines").selectAll().where("list_id", "=", id).orderBy("position").execute();
  const out = { added: 0, changed: 0, removed: 0 };
  const now = Date.now();
  for (const l of lines) {
    if (l.bought > 0) continue;
    const w = want.get(l.ingredient_id);
    if (!w) {
      out.removed++;
      if (!input.dryRun) await scope.deleteFrom("shopping_list_lines").where("id", "=", l.id).execute();
    } else if (w.need !== l.need || packText(w) !== l.pack_text) {
      out.changed++;
      if (!input.dryRun)
        await scope
          .updateTable("shopping_list_lines")
          .set({ need: w.need, pack_text: packText(w), step: stepOf(w), updated_at: now })
          .where("id", "=", l.id)
          .execute();
    }
  }
  const have = new Set(lines.map((l) => l.ingredient_id));
  let position = lines.reduce((m, l) => Math.max(m, l.position), -1) + 1;
  for (const w of want.values()) {
    if (have.has(w.ingredientId)) continue;
    out.added++;
    if (!input.dryRun)
      await scope
        .insertInto("shopping_list_lines", {
          id: crypto.randomUUID(),
          list_id: id,
          ingredient_id: w.ingredientId,
          name: w.name,
          vendor_name: w.vendorName,
          group_name: w.groupName,
          unit: w.unit,
          need: w.need,
          pack_text: packText(w),
          step: stepOf(w),
          bought: 0,
          note: null,
          position: position++,
          updated_at: now,
        })
        .execute();
  }
  return out;
}

import { createHash } from "node:crypto";
import { businessDate, type CompanyScope } from "@foodcost/db";
import { convertQty } from "@foodcost/costing";
import { InputError, loadPriceBook } from "@foodcost/kitchen";
import { siteOf, unitCentsNow } from "./stock.ts";

/**
 * Stock sent from one site to another (ADR 0031, phase 6): a batch made at a central kitchen goes on to the sites it supplies. The recipe
 * is kept ready-made at both sites (ADR 0016), so what goes is the recipe's own stock: out of the sending site's places, into the first
 * place of the receiving site. Events belong to one site, so a transfer is two `stock.transferred` events with signed moves, one at each
 * site, whose ids come from the share they belong to: sending the same share again changes nothing.
 */

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** The id of one leg of a transfer: the same share always gives the same ids. */
export function transferEventId(shareId: string, leg: "out" | "in"): string {
  const h = createHash("sha1").update(`stock-transfer:${shareId}:${leg}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface TransferInput {
  recipeId: string;
  fromSiteId: string;
  toSiteId: string;
  /** Servings of the recipe that go. */
  servings: number;
  /** What the two ids come from (a plan share). */
  shareId: string;
  userId: string | null;
  note?: string | null;
}

export interface TransferResult {
  /** True when this share was already sent: nothing was done again. */
  duplicate: boolean;
  name: string;
  /** What left the sending site, in its unit, and what arrived, in the receiving site's unit. */
  out: { qty: number; unit: string };
  in: { qty: number; unit: string };
}

export async function transferRecipe(scope: CompanyScope, input: TransferInput): Promise<TransferResult> {
  const book = await loadPriceBook(scope);
  const recipe = book.recipe(input.recipeId);
  const ref = book.prepOf(input.recipeId);
  const row = await scope.selectFrom("recipes").select("name").where("id", "=", input.recipeId).executeTakeFirst();
  if (!recipe || !row) throw new InputError("That recipe doesn't exist any more.", "recipeId");
  const name = row.name;
  if (!ref || !recipe.yield || !(recipe.servings > 0))
    throw new InputError(`${name} doesn't say how much it makes, so it can't be kept ready-made and sent on.`, "recipeId", {
      key: "{{name}} doesn't say how much it makes, so it can't be kept ready-made and sent on.",
      values: { name },
    });
  if (input.fromSiteId === input.toSiteId) throw new InputError("Choose another site than the one that makes it.", "siteId");
  const from = await siteOf(scope, input.fromSiteId);
  const to = await siteOf(scope, input.toSiteId);
  const outId = transferEventId(input.shareId, "out");
  const inId = transferEventId(input.shareId, "in");

  await scope.lock(`event:${outId}`);
  const seen = await scope.selectFrom("events").select(["type", "payload"]).where("id", "=", outId).executeTakeFirst();
  if (seen) {
    const p = JSON.parse(seen.payload) as { qty: number; unit: string; inQty?: number; inUnit?: string };
    return { duplicate: true, name, out: { qty: p.qty, unit: p.unit }, in: { qty: p.inQty ?? p.qty, unit: p.inUnit ?? p.unit } };
  }

  const items = await scope
    .selectFrom("stock_items")
    .select(["id", "site_id", "unit"])
    .where("ingredient_id", "=", ref)
    .where("archived_at", "is", null)
    .where("site_id", "in", [from.id, to.id])
    .execute();
  const source = items.find((i) => i.site_id === from.id);
  const target = items.find((i) => i.site_id === to.id);
  if (!source)
    throw new InputError(`${name} is not kept in stock at ${from.name}. Keep it there first, so what is made can be sent.`, "siteId", {
      key: "{{name}} is not kept in stock at {{name2}}. Keep it there first, so what is made can be sent.",
      values: { name, name2: from.name },
    });
  if (!target)
    throw new InputError(`${name} is not kept in stock at ${to.name}. Keep it there first, so it can receive it.`, "siteId", {
      key: "{{name}} is not kept in stock at {{name2}}. Keep it there first, so it can receive it.",
      values: { name, name2: to.name },
    });
  const batch = (servings: number, unit: string) => convertQty((servings / recipe.servings) * recipe.yield!.qty, recipe.yield!.unit, unit);
  const outQty = batch(input.servings, source.unit);
  const inQty = batch(input.servings, target.unit);
  if (outQty == null || inQty == null || !(outQty > 0))
    throw new InputError(`The quantity of ${name} can't be worked out in the unit it is kept in.`, "servings", {
      key: "The quantity of {{name}} can't be worked out in the unit it is kept in.",
      values: { name },
    });
  const taken = round(outQty);
  const arrives = round(inQty);

  for (const id of [source.id, target.id].sort()) await scope.lock(`stock-item:${id}`);
  let q = scope
    .selectFrom("stock_levels")
    .innerJoin("stock_locations", "stock_locations.id", "stock_levels.location_id")
    .select(["stock_levels.id", "stock_levels.location_id", "stock_levels.qty", "stock_locations.position", "stock_locations.name_key"])
    .where("stock_levels.stock_item_id", "=", source.id)
    .where("stock_locations.archived_at", "is", null)
    .orderBy("stock_locations.position")
    .orderBy("stock_locations.name_key");
  if (scope.kind === "postgres") q = q.forUpdate("stock_levels");
  const levels = await q.execute();
  const have = round(levels.reduce((t, l) => t + Math.max(l.qty, 0), 0));
  if (have < taken)
    throw new InputError(
      `Only ${have} ${source.unit} of ${name} is kept at ${from.name}; ${taken} ${source.unit} is to go. Record that it was made first, or count it.`,
      "servings",
      {
        key: "Only {{have}} {{unit}} of {{name}} is kept at {{name2}}; {{taken}} {{unit}} is to go. Record that it was made first, or count it.",
        values: { have, unit: source.unit, name, name2: from.name, taken },
      },
    );
  const moves: { itemId: string; locationId: string; qty: number; unit: string; unitCents?: number }[] = [];
  const price = unitCentsNow(book.pack(ref), source.unit);
  let need = taken;
  for (const l of levels) {
    if (need <= 0) break;
    const take = round(Math.min(need, Math.max(l.qty, 0)));
    if (take <= 0) continue;
    need = round(need - take);
    await scope
      .updateTable("stock_levels")
      .set({ qty: round(l.qty - take) })
      .where("id", "=", l.id)
      .execute();
    moves.push({ itemId: source.id, locationId: l.location_id, qty: -take, unit: source.unit, ...price });
  }

  const place = await scope
    .selectFrom("stock_locations")
    .select("id")
    .where("site_id", "=", to.id)
    .where("archived_at", "is", null)
    .orderBy("position")
    .orderBy("name_key")
    .executeTakeFirst();
  if (!place)
    throw new InputError(`Add a stock location at ${to.name} first.`, "siteId", {
      key: "Add a stock location at {{name}} first.",
      values: { name: to.name },
    });
  const own = await scope
    .selectFrom("stock_levels")
    .select(["id", "qty"])
    .where("stock_item_id", "=", target.id)
    .where("location_id", "=", place.id)
    .executeTakeFirst();
  if (own)
    await scope
      .updateTable("stock_levels")
      .set({ qty: round(own.qty + arrives) })
      .where("id", "=", own.id)
      .execute();
  else
    await scope
      .insertInto("stock_levels", {
        id: crypto.randomUUID(),
        stock_item_id: target.id,
        location_id: place.id,
        qty: arrives,
        counted_at: null,
        counted_by: null,
        estimated: 0,
      })
      .execute();

  const at = Date.now();
  const note = input.note ? String(input.note).slice(0, 500) : undefined;
  const leg = (id: string, site: typeof from, direction: "out" | "in", legMoves: typeof moves) =>
    scope
      .insertInto("events", {
        id,
        site_id: site.id,
        device_id: null,
        device_seq: null,
        user_id: input.userId,
        type: "stock.transferred",
        business_date: businessDate(at, site.time_zone, site.business_day_starts_minute),
        training: 0,
        payload: JSON.stringify({
          direction,
          recipeId: input.recipeId,
          shareId: input.shareId,
          fromSiteId: from.id,
          toSiteId: to.id,
          servings: input.servings,
          qty: taken,
          unit: source.unit,
          inQty: arrives,
          inUnit: target.unit,
          note,
          moves: legMoves,
        }),
        at,
        recorded_at: at,
      })
      .execute();
  await leg(outId, from, "out", moves);
  await leg(inId, to, "in", [
    { itemId: target.id, locationId: place.id, qty: arrives, unit: target.unit, ...unitCentsNow(book.pack(ref), target.unit) },
  ]);
  return { duplicate: false, name, out: { qty: taken, unit: source.unit }, in: { qty: arrives, unit: target.unit } };
}

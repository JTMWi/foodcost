import { businessDate, type CompanyScope, type SalesChannel } from "@foodcost/db";
import {
  convertQty,
  convertVia,
  ingredientAmounts,
  isUnit,
  recipeAmounts,
  type Held,
  type IngredientAmount,
  type UsageProblem,
} from "@foodcost/costing";
import { InputError, loadPriceBook, partServings } from "@foodcost/kitchen";
import { OLD_EXPIRED_REASON, wasteReasons } from "./moves.ts";
import { unitCentsNow } from "./stock.ts";

/**
 * The one stock-movement function (ADR 0002 item 5): "made N of recipe X",
 * "received N of ingredient Z" (a delivery, onto one location),
 * "sold N of menu item Y", "threw away N of Z". It expands recipes into
 * ingredients, takes them off the stock of the ingredients kept track of at
 * the site, and writes one append-only event saying what happened, who did
 * it and what moved. A bought till, our own kitchen screen and this app all
 * use it.
 *
 * Stock comes off the item's locations in their listed order; it never goes
 * below 0, and what could not be taken off is reported as short (a count is
 * due). A dish recorded both as made and as sold would come off twice, so
 * record each dish one way.
 *
 * A recipe the site keeps in stock ready-made (ADR 0016) is the exception to "expands recipes":
 * making it takes its ingredients off and puts what it makes into its own stock; a dish or recipe
 * that uses it takes it from that stock. Every amount on the event carries the price of one unit
 * at that moment (`unitCents`), so reports about a past period don't move with later prices.
 */

export type UsageKind = "made" | "sold" | "wasted" | "received";

export const USAGE_EVENT: Record<UsageKind, string> = {
  made: "production.made",
  sold: "sale.recorded",
  wasted: "stock.wasted",
  received: "stock.received",
};

export interface UsageInput {
  kind: UsageKind;
  /** Exactly one of these. made: a recipe. sold: a menu item. wasted: any of the three. */
  recipeId?: string | null;
  menuItemId?: string | null;
  ingredientId?: string | null;
  /** received, and what a made recipe adds to its own stock: where it was put (default: the item's first location). wasted: taken from here first. */
  locationId?: string | null;
  /** Servings of a recipe, portions of a menu item, or an amount of an ingredient in `unit`. */
  qty: number;
  unit?: string | null;
  siteId?: string | null;
  userId: string | null;
  staffId?: string | null;
  deviceId?: string | null;
  stationId?: string | null;
  channel?: SalesChannel | null;
  note?: string | null;
  /** wasted: why, one of the company's waste reasons (see wasteReasons). */
  reason?: string | null;
  /**
   * sold: what the dish got on top (add-ons of a kitchen order), each an ingredient and the whole amount for this sale. They come off
   * the stock in the same event as the dish.
   */
  extras?: { ingredientId: string; qty: number; unit: string; name?: string }[] | null;
  /** The sender's own id for this event: sending it again does nothing (tills retry). */
  eventId?: string | null;
  at?: number;
  /** Training orders are recorded but never move stock. */
  training?: boolean;
  /** wasted, of a dish: the sold entry a guest sent back (order-history.ts). The reason is then "Sent back by a guest", whatever the list says. */
  sentBackOf?: string | null;
  /** wasted, of an ingredient: a correction of an amount a shopping list put into stock too high. The reason is then SHOPPING_FIX_REASON, whatever the list says. */
  shoppingFix?: boolean;
}

/** The waste reason of stock a shopping list took back out because the amount bought was lowered; `setBought` in shopping-lists.ts books it. */
export const SHOPPING_FIX_REASON = "Shopping list correction";

/** The waste reason of a dish a guest sent back; `sentBack` in order-history.ts books it. */
export const SENT_BACK_REASON = "Sent back by a guest";

export interface UsageResult {
  eventId: string;
  /** True when this event id was already recorded: nothing was done again. */
  duplicate: boolean;
  /**
   * What came off (or, for a delivery, went on) per place. `late`: the place was counted after this happened, so the
   * count already saw it and the figure there was left alone.
   */
  moves: { itemId: string; ingredientId: string; name: string; locationId: string; qty: number; unit: string; late?: true }[];
  /** made: what the recipe put into its own stock, when the site keeps it ready-made. */
  made?: { itemId: string; ingredientId: string; name: string; locationId: string; qty: number; unit: string; late?: true };
  /** Amounts that could not come off because the stock was already at 0. */
  short: { itemId: string; name: string; qty: number; unit: string }[];
  /** Ingredients used that are not kept track of here, or whose unit doesn't match the stock unit. */
  skipped: { ingredientId: string; name: string; reason: "not_tracked" | "units_differ" | "group_without_default" }[];
  problems: { recipeId: string; problem: UsageProblem }[];
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: UsageKind[] = ["made", "sold", "wasted", "received"];

export async function recordUsage(scope: CompanyScope, input: UsageInput): Promise<UsageResult> {
  if (!KINDS.includes(input.kind)) throw new InputError("Choose made, sold or thrown away.", "kind");
  const targets = [input.recipeId, input.menuItemId, input.ingredientId].filter(Boolean);
  if (targets.length !== 1) throw new InputError("Choose one recipe, dish or ingredient.", "target");
  if (input.kind === "made" && !input.recipeId) throw new InputError("Choose the recipe that was made.", "recipeId");
  if (input.kind === "sold" && !input.menuItemId) throw new InputError("Choose the dish that was sold.", "menuItemId");
  if (input.kind === "received" && !input.ingredientId) throw new InputError("Choose the ingredient that came in.", "ingredientId");
  const qty = Number(input.qty);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000) throw new InputError("The quantity is a number above 0.", "qty");
  const extras = input.extras ?? [];
  if (extras.length && input.kind !== "sold") throw new InputError("Only a dish that was sold has add-ons.", "extras");
  for (const e of extras)
    if (!Number.isFinite(e.qty) || e.qty <= 0 || e.qty > 1_000_000 || !isUnit(e.unit))
      throw new InputError("An add-on is a quantity above 0 in a unit from the list.", "extras");
  if (input.eventId != null && !ID.test(input.eventId)) throw new InputError("The event id is not valid.", "eventId");

  let reason: string | null = null;
  if (input.sentBackOf) {
    if (input.kind !== "wasted" || !input.menuItemId) throw new InputError("Only a dish that was sold can be sent back.", "sentBackOf");
    reason = SENT_BACK_REASON;
  } else if (input.shoppingFix) {
    if (input.kind !== "wasted" || !input.ingredientId)
      throw new InputError("Only an ingredient can be taken back off a shopping list.", "shoppingFix");
    reason = SHOPPING_FIX_REASON;
  } else if (input.reason != null && String(input.reason).trim()) {
    if (input.kind !== "wasted") throw new InputError("A reason is only for stock thrown away.", "reason");
    reason = String(input.reason).trim();
  }
  if (input.kind === "wasted" && !reason) throw new InputError("Choose why it was thrown away.", "reason");

  const eventId = input.eventId ?? crypto.randomUUID();
  if (input.eventId) {
    // A till that sends the same event twice at once: the second waits here, then sees the first.
    await scope.lock(`event:${input.eventId}`);
    const seen = await scope.selectFrom("events").select("id").where("id", "=", input.eventId).executeTakeFirst();
    if (seen) return { eventId, duplicate: true, moves: [], short: [], skipped: [], problems: [] };
  }

  if (reason && !input.sentBackOf && !input.shoppingFix) {
    const allowed = await wasteReasons(scope);
    // The default "Past its date" is now "Expired": a stale screen or queued count still gets through, and is recorded under the new word.
    if (reason === OLD_EXPIRED_REASON && !allowed.includes(reason) && allowed.includes("Expired")) reason = "Expired";
    if (!allowed.includes(reason)) throw new InputError("Choose a reason from the list.", "reason");
  }

  const siteQ = scope.selectFrom("sites").select(["id", "time_zone", "business_day_starts_minute"]).where("archived_at", "is", null);
  const site = input.siteId
    ? await siteQ.where("id", "=", input.siteId).executeTakeFirst()
    : await siteQ.orderBy("created_at").executeTakeFirst();
  if (!site) throw new InputError(input.siteId ? "That site doesn't exist." : "Add a site first.", "siteId");

  // What the event uses, in ingredient (or group) amounts.
  const book = await loadPriceBook(scope);
  // Recipes this site keeps in stock ready-made: using one takes it from that stock.
  const heldHere = new Set(
    (
      await scope
        .selectFrom("stock_items")
        .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
        .select("stock_items.ingredient_id")
        .where("stock_items.site_id", "=", site.id)
        .where("stock_items.archived_at", "is", null)
        .where("ingredients.kind", "=", "prep")
        .execute()
    ).map((r) => r.ingredient_id),
  );
  const held: Held = (recipeId) => {
    const ref = book.prepOf(recipeId);
    return ref && heldHere.has(ref) ? ref : null;
  };
  let amounts: IngredientAmount[] = [];
  const problems: UsageResult["problems"] = [];
  if (input.recipeId) {
    const r = await scope.selectFrom("recipes").select("id").where("id", "=", input.recipeId).executeTakeFirst();
    if (!r) throw new InputError("That recipe doesn't exist any more.", "recipeId");
    // Made: always from its ingredients. Thrown away: from its own stock when it is kept ready-made.
    const x = input.kind === "made" ? ingredientAmounts(book, r.id, qty, [], held) : recipeAmounts(book, r.id, qty, [], held);
    amounts = x.amounts;
    problems.push(...x.problems);
  } else if (input.menuItemId) {
    const m = await scope.selectFrom("menu_items").select("id").where("id", "=", input.menuItemId).executeTakeFirst();
    if (!m) throw new InputError("That dish isn't on the menu any more.", "menuItemId");
    const parts = await scope.selectFrom("menu_item_components").selectAll().where("menu_item_id", "=", m.id).orderBy("position").execute();
    for (const p of parts) {
      if (p.recipe_id) {
        // Servings of the recipe, or an amount of what it makes turned into servings (like a recipe line).
        const s = partServings(book, p);
        if (s.servings == null) {
          problems.push({ recipeId: p.recipe_id, problem: s.problem });
          continue;
        }
        const x = recipeAmounts(book, p.recipe_id, s.servings * qty, [], held);
        amounts.push(...x.amounts);
        problems.push(...x.problems);
      } else if (p.ingredient_id) amounts.push({ ref: p.ingredient_id, qty: p.qty * qty, unit: p.unit });
    }
    // Add-ons come off with the dish. One whose ingredient is not kept track of here is listed as skipped, like any other.
    for (const e of extras) amounts.push({ ref: e.ingredientId, qty: e.qty, unit: e.unit });
  } else {
    const i = await scope.selectFrom("ingredients").select("id").where("id", "=", input.ingredientId!).executeTakeFirst();
    if (!i) throw new InputError("That ingredient doesn't exist any more.", "ingredientId");
    if (!isUnit(input.unit)) throw new InputError("Choose a unit from the list.", "unit");
    amounts = [{ ref: i.id, qty, unit: input.unit }];
  }

  // Groups are taken from their default ingredient, like in costing.
  const groups = new Map(
    (await scope.selectFrom("ingredient_groups").select(["id", "name", "default_ingredient_id"]).execute()).map((g) => [g.id, g]),
  );
  const names = new Map((await scope.selectFrom("ingredients").select(["id", "name"]).execute()).map((i) => [i.id, i.name]));
  const skipped: UsageResult["skipped"] = [];
  const perIngredient = new Map<string, IngredientAmount[]>();
  for (const a of amounts) {
    const g = groups.get(a.ref);
    const ingredientId = g ? g.default_ingredient_id : a.ref;
    if (!ingredientId) {
      skipped.push({ ingredientId: a.ref, name: g!.name, reason: "group_without_default" });
      continue;
    }
    perIngredient.set(ingredientId, [...(perIngredient.get(ingredientId) ?? []), a]);
  }

  // What a made recipe puts into its own stock.
  const madeRef = input.kind === "made" ? held(input.recipeId!) : null;
  const wanted = [...perIngredient.keys(), ...(madeRef ? [madeRef] : [])];
  const items = wanted.length
    ? await scope
        .selectFrom("stock_items")
        .select(["id", "ingredient_id", "unit"])
        .where("site_id", "=", site.id)
        .where("archived_at", "is", null)
        .where("ingredient_id", "in", wanted)
        .execute()
    : [];
  const itemOf = new Map(items.map((i) => [i.ingredient_id, i]));
  // A place's first delivery adds its level row: one item at a time, so two at once can't both add it.
  for (const id of items.map((i) => i.id).sort()) await scope.lock(`stock-item:${id}`);
  // Two tills selling at the same moment must not both start from the same count: on PostgreSQL the
  // levels are locked until this transaction ends (SQLite writes one transaction at a time).
  let levelQuery = items.length
    ? scope
        .selectFrom("stock_levels")
        .innerJoin("stock_locations", "stock_locations.id", "stock_levels.location_id")
        .select([
          "stock_levels.id",
          "stock_levels.stock_item_id",
          "stock_levels.location_id",
          "stock_levels.qty",
          "stock_levels.counted_at",
        ])
        .where(
          "stock_levels.stock_item_id",
          "in",
          items.map((i) => i.id),
        )
        .where("stock_locations.archived_at", "is", null)
        .orderBy("stock_locations.position")
        .orderBy("stock_locations.name_key")
    : null;
  if (levelQuery && scope.kind === "postgres") levelQuery = levelQuery.forUpdate("stock_levels");
  const levels = levelQuery ? await levelQuery.execute() : [];

  // A phone or till whose clock runs ahead can't put a use in the future.
  const now = Date.now();
  const at = Math.min(input.at ?? now, now);
  /**
   * Sent late (a till's batch, a phone without signal): a place that was counted after this happened already shows
   * the shelf without it, so its figure is left alone. The move is still written, marked `late`, on that place: the
   * usage report between two stocktakes counts it, the figure does not. The same rule as a late count, from the
   * other side.
   */
  const countedSince = (l: { counted_at: number | null }) => l.counted_at != null && at < Number(l.counted_at);

  const moves: UsageResult["moves"] = [];
  const short: UsageResult["short"] = [];
  const updates: { id: string; qty: number }[] = [];
  const inserts: { id: string; stock_item_id: string; location_id: string; qty: number }[] = [];
  /** Adds to one location: the one given, or the item's first. */
  const putAway = async (item: { id: string; unit: string }, ingredientId: string, name: string, add: number) => {
    const locs = await scope
      .selectFrom("stock_locations")
      .select("id")
      .where("site_id", "=", site.id)
      .where("archived_at", "is", null)
      .orderBy("position")
      .orderBy("name_key")
      .execute();
    const own = levels.filter((l) => l.stock_item_id === item.id);
    const locationId = input.locationId ?? own[0]?.location_id ?? locs[0]?.id;
    if (!locationId || !locs.some((l) => l.id === locationId))
      throw new InputError(locs.length ? "That location doesn't exist at this site." : "Add a stock location first.", "locationId");
    const level = own.find((l) => l.location_id === locationId);
    const late = !!level && countedSince(level);
    if (late) {
      // Counted there since it came in: the count saw it.
    } else if (level) updates.push({ id: level.id, qty: round(level.qty + add) });
    else inserts.push({ id: crypto.randomUUID(), stock_item_id: item.id, location_id: locationId, qty: add });
    return { itemId: item.id, ingredientId, name, locationId, qty: add, unit: item.unit, ...(late ? { late: true as const } : {}) };
  };
  let made: UsageResult["made"];
  if (input.kind === "received") {
    // A delivery goes onto one location: the one given, or the item's first.
    const [ingredientId, list] = [...perIngredient][0]!;
    const name = names.get(ingredientId) ?? "";
    const item = itemOf.get(ingredientId);
    const c = item ? convertVia(list[0]!.qty, list[0]!.unit, item.unit, book.nutrition(ingredientId)) : null;
    if (!item) skipped.push({ ingredientId, name, reason: "not_tracked" });
    else if (c == null) skipped.push({ ingredientId, name, reason: "units_differ" });
    else moves.push(await putAway(item, ingredientId, name, round(c)));
  } else {
    for (const [ingredientId, list] of perIngredient) {
      // Thrown away from one place: that place first, then the others in their order.
      const order = (l: { location_id: string }) =>
        input.kind === "wasted" && input.locationId && l.location_id === input.locationId ? 0 : 1;
      const name = names.get(ingredientId) ?? "";
      const item = itemOf.get(ingredientId);
      if (!item) {
        skipped.push({ ingredientId, name, reason: "not_tracked" });
        continue;
      }
      let need = 0;
      let convertible = true;
      for (const a of list) {
        // Spoons or pieces of something kept in kilos: through what it weighs, when the price list says.
        const c = convertVia(a.qty, a.unit, item.unit, book.nutrition(ingredientId));
        if (c == null) convertible = false;
        else need += c;
      }
      if (!convertible) {
        skipped.push({ ingredientId, name, reason: "units_differ" });
        continue;
      }
      need = round(need);
      for (const l of levels.filter((x) => x.stock_item_id === item.id).sort((a, b) => order(a) - order(b))) {
        if (need <= 0) break;
        if (countedSince(l)) {
          // Whatever was still to come off had left this place before it was counted.
          moves.push({ itemId: item.id, ingredientId, name, locationId: l.location_id, qty: need, unit: item.unit, late: true });
          need = 0;
          break;
        }
        const take = round(Math.min(need, Math.max(l.qty, 0)));
        if (take <= 0) continue;
        need = round(need - take);
        moves.push({ itemId: item.id, ingredientId, name, locationId: l.location_id, qty: take, unit: item.unit });
        updates.push({ id: l.id, qty: round(l.qty - take) });
      }
      if (need > 0) short.push({ itemId: item.id, name, qty: need, unit: item.unit });
    }
    if (madeRef) {
      // The batch goes into the recipe's own stock: the servings made, in what the recipe says it makes.
      const recipe = book.recipe(input.recipeId!);
      const item = itemOf.get(madeRef);
      const name = names.get(madeRef) ?? "";
      const batch =
        item && recipe?.yield && recipe.servings > 0
          ? convertQty((qty / recipe.servings) * recipe.yield.qty, recipe.yield.unit, item.unit)
          : null;
      if (!item || batch == null) skipped.push({ ingredientId: madeRef, name, reason: "units_differ" });
      else if (round(batch) > 0) made = await putAway(item, madeRef, name, round(batch));
    }
  }

  const training = input.training ? 1 : 0;
  if (!training) {
    for (const u of updates) await scope.updateTable("stock_levels").set({ qty: u.qty }).where("id", "=", u.id).execute();
    for (const r of inserts) await scope.insertInto("stock_levels", { ...r, counted_at: null, counted_by: null, estimated: 0 }).execute();
  }

  const ingredientOf = new Map(items.map((i) => [i.id, i.ingredient_id]));
  /** The price of one unit now, kept on the event. */
  const price = (ingredientId: string | undefined, unit: string) => unitCentsNow(ingredientId ? book.pack(ingredientId) : null, unit);
  await scope
    .insertInto("events", {
      id: eventId,
      site_id: site.id,
      device_id: input.deviceId ?? null,
      device_seq: null,
      user_id: input.userId,
      type: USAGE_EVENT[input.kind],
      business_date: businessDate(at, site.time_zone, site.business_day_starts_minute),
      training,
      payload: JSON.stringify({
        recipeId: input.recipeId ?? undefined,
        menuItemId: input.menuItemId ?? undefined,
        ingredientId: input.ingredientId ?? undefined,
        qty,
        unit: input.ingredientId ? input.unit : undefined,
        channel: input.channel ?? undefined,
        staffId: input.staffId ?? null,
        stationId: input.stationId ?? null,
        note: input.note?.slice(0, 500) || undefined,
        reason: reason ?? undefined,
        sentBackOf: input.sentBackOf ?? undefined,
        extras: extras.length ? extras.map((e) => ({ ingredientId: e.ingredientId, qty: e.qty, unit: e.unit, name: e.name })) : undefined,
        moves: training
          ? []
          : [
              ...moves.map(({ name: _n, ...m }) => ({ ...m, ...price(m.ingredientId, m.unit) })),
              // Put into stock by a "taken off" event: a negative amount (see MOVES in stock.ts).
              ...(made ? [{ ...made, name: undefined, qty: -made.qty, ...price(made.ingredientId, made.unit) }] : []),
            ],
        short: training ? [] : short.map(({ name: _n, ...s }) => ({ ...s, ...price(ingredientOf.get(s.itemId), s.unit) })),
        skipped: skipped.map(({ name: _n, ...s }) => s),
        problems,
      }),
      at,
      recorded_at: Date.now(),
    })
    .execute();

  return training
    ? { eventId, duplicate: false, moves: [], short: [], skipped, problems }
    : { eventId, duplicate: false, moves, short, skipped, problems, ...(made ? { made } : {}) };
}

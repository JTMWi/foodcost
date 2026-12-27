import type { Context, Hono } from "hono";
import { getCompanyApps, memberNames, type StartApp } from "@foodcost/auth";
import { InputError } from "@foodcost/kitchen";
import {
  archiveLocation,
  setShelfOrder,
  cancelStocktake,
  checkLevels,
  createLocation,
  finishStocktake,
  cleanGroup,
  getStock,
  getStocktake,
  itemHistory,
  listStocktakes,
  moveStock,
  openStocktake,
  recordCount,
  recordUsage,
  renameLocation,
  setWasteReasons,
  startStocktake,
  wasteReasons,
  type MoveInput,
  lastTwoStocktakes,
  stockValueReport,
  usageReport,
  usageTable,
  valueTable,
  wasteReport,
  wasteTable,
  stopTracking,
  trackItem,
  updateItem,
  type CountInput,
  type TrackInput,
  type UsageInput,
} from "@foodcost/stock";
import { csvOr, type Env, type Kit } from "./route-kit.ts";

/** Stock: locations, items, counts, stocktakes, use, moves and stock reports. */
export function stockRoutes(app: Hono<Env>, k: Kit, startApp: StartApp = "kitchen") {
  const { db, allowed, refuse, changeContext, run, body } = k;
  // Stock alone (ADR 0046) keeps no recipes: what is made from one, or sold as a dish, is refused there.
  const refuseRecipes = async (c: Context<Env>) => {
    const apps = await run(c, (s) => getCompanyApps(s, startApp));
    return apps.kitchen ? null : c.json({ error: "Recipes are not part of this install.", appOff: "kitchen" }, 403);
  };
  // Stock: counting is for cooks too (stock count); setting up locations and items needs stock setup.
  app.get("/stock", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(
      await run(c, (s) =>
        getStock(s, {
          siteId: c.req.query("site") ?? null,
          withValue: allowed(c, "cost", "read"),
          group: cleanGroup(c.req.query("group")),
        }),
      ),
    );
  });
  app.post("/stock/locations", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{ name: string; siteId?: string }>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => createLocation(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.patch("/stock/locations/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{ name: string }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => renameLocation(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });
  // The order the items of a place are walked in (counting walks it). A layout choice, so anyone who counts may set it.
  app.put("/stock/locations/:id/shelf-order", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ itemIds: string[] }>(c);
    await run(c, (s) => setShelfOrder(s, c.req.param("id"), input.itemIds));
    return c.json({ ok: true });
  });
  app.delete("/stock/locations/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => archiveLocation(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.post("/stock/items", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<TrackInput>(c);
    if (input.recipeId != null) {
      const no = await refuseRecipes(c);
      if (no) return no;
    }
    const ctx = changeContext(c);
    const id = await run(c, (s) => trackItem(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.patch("/stock/items/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{
      minQty?: number | null;
      parQty?: number | null;
      step?: number;
      packName?: string | null;
      packSize?: number | null;
      servingSize?: number | null;
      lossPercent?: number | null;
      locationIds?: string[];
    }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updateItem(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/stock/items/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => stopTracking(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  /** A count as sent by a phone; `at` only for counts made without signal and sent later (at most a week back). */
  type CountBody = Pick<CountInput, "itemId" | "locationId" | "qty" | "packs" | "open" | "estimated" | "at" | "stocktakeId" | "eventId">;
  const countInput = (c: Context<Env>, b: CountBody): CountInput => {
    const now = Date.now();
    if (b.at != null && (!Number.isFinite(b.at) || b.at < now - 7 * 86_400_000))
      throw new InputError("This count is more than a week old, so it wasn't added. Count again.", "at");
    return {
      itemId: String(b.itemId ?? ""),
      locationId: String(b.locationId ?? ""),
      qty: b.qty,
      packs: b.packs ?? null,
      open: b.open ?? null,
      estimated: b.estimated === true,
      at: b.at ?? undefined,
      stocktakeId: b.stocktakeId ?? null,
      eventId: b.eventId ?? null,
      userId: c.get("member").userId,
    };
  };
  app.put("/stock/count", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = countInput(c, await body<CountBody>(c));
    return c.json(await run(c, (s) => recordCount(s, input)));
  });
  // Counts kept on a phone while it had no signal, sent together. Each is saved on its own, so one
  // that can't be saved (an item no longer kept) doesn't hold up the others; each says how it went.
  app.post("/stock/counts", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ counts?: CountBody[] }>(c);
    if (!Array.isArray(input.counts) || input.counts.length > 200) throw new InputError("Send up to 200 counts at a time.", "counts");
    const results = [];
    for (const b of input.counts) {
      try {
        const r = await run(c, (s) => recordCount(s, countInput(c, b)));
        results.push({ eventId: b.eventId ?? null, ok: true as const, ...r });
      } catch (e) {
        if (!(e instanceof InputError)) throw e;
        results.push({ eventId: b.eventId ?? null, ok: false as const, error: e.message });
      }
    }
    return c.json({ results });
  });

  // Stocktakes: whoever counts can start, count and finish one; cancelling needs stock setup.
  // The value of the stock (and of the differences) only for roles that see costs.
  app.get("/stocktakes", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    const siteId = c.req.query("site") ?? null;
    return c.json(await run(c, async (s) => ({ open: await openStocktake(s, { siteId }), recent: await listStocktakes(s, { siteId }) })));
  });
  app.post("/stocktakes", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ siteId?: string | null; note?: string | null }>(c);
    const r = await run(c, (s) =>
      startStocktake(s, { siteId: input.siteId ?? null, note: input.note ?? null, userId: c.get("member").userId }),
    );
    return c.json(r, r.alreadyOpen ? 200 : 201);
  });
  app.get("/stocktakes/:id", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, (s) => getStocktake(s, c.req.param("id"), { withValue: allowed(c, "cost", "read") })));
  });
  app.post("/stocktakes/:id/finish", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await finishStocktake(s, { id, userId: c.get("member").userId });
        return getStocktake(s, id, { withValue: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stocktakes/:id/cancel", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    await run(c, (s) => cancelStocktake(s, { id: c.req.param("id"), userId: c.get("member").userId }));
    return c.json({ ok: true });
  });

  // Made or thrown away: whoever counts stock (cooks too). Sold by hand: stock setup (tills will send sales themselves).
  app.post("/stock/used", async (c) => {
    const input = await body<Omit<UsageInput, "userId" | "deviceId" | "training" | "at">>(c);
    if (!allowed(c, "stock", input.kind === "sold" ? "setup" : "count")) return refuse(c);
    if (input.kind === "made" || input.recipeId != null || input.menuItemId != null) {
      const no = await refuseRecipes(c);
      if (no) return no;
    }
    const { kind, recipeId, menuItemId, ingredientId, qty, unit, siteId, locationId, channel, note, eventId, reason } = input;
    const done = await run(c, async (s) => {
      const r = await recordUsage(s, {
        kind,
        recipeId,
        menuItemId,
        ingredientId,
        qty,
        unit,
        siteId,
        locationId,
        channel,
        note,
        eventId,
        reason,
        userId: c.get("member").userId,
      });
      // An ingredient taken off in a unit that can't be converted took nothing off: say so, and keep nothing (this
      // runs in the transaction, so throwing undoes the event too). Anything else skipped stays a 201 with the list.
      const lost = r.skipped.find((x) => x.reason === "units_differ");
      if (ingredientId && !r.duplicate && !r.moves.length && !r.short.length && lost && r.skipped.every((x) => x.reason === "units_differ"))
        throw new InputError(
          `${lost.name} is kept in a unit that ${unit ?? "that unit"} can't be converted to, so nothing was taken off. Use the unit it is kept in, or add what it weighs under Ingredients.`,
          "unit",
          {
            key: "{{name}} is kept in a unit that {{v1}} can't be converted to, so nothing was taken off. Use the unit it is kept in, or add what it weighs under Ingredients.",
            values: { name: lost.name, v1: unit ?? "that unit" },
          },
        );
      return r;
    });
    return c.json(done, 201);
  });
  // Moving stock between locations: whoever counts stock.
  app.post("/stock/moved", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const b = await body<Omit<MoveInput, "userId" | "deviceId">>(c);
    return c.json(
      await run(c, (s) =>
        moveStock(s, {
          itemId: b.itemId,
          fromLocationId: b.fromLocationId,
          toLocationId: b.toLocationId,
          qty: b.qty,
          unit: b.unit ?? null,
          note: b.note ?? null,
          eventId: b.eventId ?? null,
          userId: c.get("member").userId,
        }),
      ),
      201,
    );
  });
  /** What happened to one item: amounts only, so cooks see it too. Names of the people come from their accounts. */
  app.get("/stock/items/:id/history", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    const entries = await run(c, (s) => itemHistory(s, c.req.param("id"), { limit: Number(c.req.query("limit") ?? 50) || 50 }));
    const ids = [...new Set(entries.map((e) => e.userId).filter((x): x is string => !!x))];
    // Only people who are members of this company are named.
    const names = await memberNames(db, c.get("member").companyId, ids);
    return c.json(entries.map((e) => ({ ...e, by: e.userId ? (names.get(e.userId) ?? null) : null })));
  });
  app.get("/stock/waste-reasons", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, wasteReasons));
  });
  app.put("/stock/waste-reasons", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{ reasons?: unknown }>(c);
    return c.json(await run(c, (s) => setWasteReasons(s, input.reasons)));
  });

  // Stock numbers (value, usage between two stocktakes, waste by reason): roles that see costs and reports.
  // JSON, or a CSV download with ?format=csv (&sep=semicolon for a decimal comma).
  const numbers = (c: Context<Env>) => allowed(c, "report", "read") && allowed(c, "cost", "read") && allowed(c, "stock", "read");
  app.get("/stock/reports/value", async (c) => {
    if (!numbers(c)) return refuse(c);
    const v = await run(c, (s) => stockValueReport(s, { group: cleanGroup(c.req.query("group")) }));
    return csvOr(c, v, valueTable(v), "stock-value");
  });
  app.get("/stock/reports/usage", async (c) => {
    if (!numbers(c)) return refuse(c);
    const u = await run(c, async (s) => {
      let ids: [string, string] | null = c.req.query("from") && c.req.query("to") ? [c.req.query("from")!, c.req.query("to")!] : null;
      ids ??= await lastTwoStocktakes(s, { siteId: c.req.query("site") ?? null });
      if (!ids) throw new InputError("Finish two stocktakes at this site first: usage is worked out between two of them.", "from");
      return usageReport(s, { fromId: ids[0], toId: ids[1], group: cleanGroup(c.req.query("group")) });
    });
    return csvOr(c, u, usageTable(u), "stock-usage");
  });
  app.get("/stock/reports/waste", async (c) => {
    if (!numbers(c)) return refuse(c);
    const w = await run(c, (s) =>
      wasteReport(s, {
        siteId: c.req.query("site") ?? null,
        from: c.req.query("from") ?? "",
        to: c.req.query("to") ?? "",
        group: cleanGroup(c.req.query("group")),
      }),
    );
    return csvOr(c, w, wasteTable(w), "stock-waste");
  });
  /**
   * Every stock figure worked out again from its counts and movements, and where the two disagree. Amounts only, no
   * money, and it changes nothing: a figure that is off is put right by counting the item there.
   */
  app.get("/stock/reports/check", async (c) => {
    if (!allowed(c, "report", "read") || !allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, (s) => checkLevels(s)));
  });
}

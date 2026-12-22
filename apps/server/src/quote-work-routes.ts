import type { Hono } from "hono";
import { getCompanyApps } from "@foodcost/auth";
import { InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { getQuote, markWork, type Quote } from "@foodcost/quotes";
import { getLookAheadDays, loadPriceBook, localMoment, partServings } from "@foodcost/kitchen";
import { bookOrder, createOrder, createPlan, orderSuggestions, refuseWhereTillSigns } from "@foodcost/stock";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Turning an accepted quote into work (ADR 0038, phase Q3), by one press of a button and never by itself. It makes only drafts that stay
 * the kitchen's to change or remove: a planned batch for each recipe the dishes use (on the day of the event), a parked kitchen order for
 * the dishes (waiting until a little before the event), and draft supplier orders for what those plans need, one per supplier. Nothing is
 * recorded as made or sold, nothing is sent to a supplier, and the quote remembers what was made so a second press makes nothing.
 */
const DAY_MS = 86_400_000;

/** The recipes a quote's dishes take, and the lines that need no recipe (free lines, dishes made of plain ingredients only). */
async function needsOf(s: CompanyScope, quote: Quote) {
  const book = await loadPriceBook(s);
  const recipes = new Map<string, { name: string; servings: number }>();
  const notPlanned: string[] = [];
  const dishes = new Map<string, { name: string; qty: number }>();
  for (const l of quote.lines) {
    if (l.kind !== "dish" || !l.menuItemId) continue;
    const there = dishes.get(l.menuItemId);
    dishes.set(l.menuItemId, { name: l.name, qty: (there?.qty ?? 0) + l.qty });
    const parts = await s
      .selectFrom("menu_item_components")
      .select(["recipe_id", "ingredient_id", "qty", "unit"])
      .where("menu_item_id", "=", l.menuItemId)
      .execute();
    let any = false;
    for (const p of parts) {
      if (!p.recipe_id) continue;
      const per = partServings(book, p).servings;
      if (per == null) continue;
      any = true;
      const rec = await s.selectFrom("recipes").select(["id", "name"]).where("id", "=", p.recipe_id).executeTakeFirst();
      if (!rec) continue;
      const have = recipes.get(rec.id);
      recipes.set(rec.id, { name: rec.name, servings: (have?.servings ?? 0) + per * l.qty });
    }
    if (!any && !notPlanned.includes(l.name)) notPlanned.push(l.name);
  }
  return { recipes, notPlanned, dishes };
}

export function quoteWorkRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, changeContext } = k;
  const today = () => new Date().toISOString().slice(0, 10);
  const mayWork = (c: Parameters<typeof allowed>[0]) =>
    allowed(c, "quote", "write") && allowed(c, "stock", "setup") && allowed(c, "order", "book");

  /** What the button would make, without making anything. */
  app.get("/quotes/:id/work", async (c) => {
    if (!allowed(c, "quote", "read")) return refuse(c);
    return c.json(
      await run(c, async (s) => {
        const q = await getQuote(s, c.req.param("id"), { withCosts: false, today: today() });
        const apps = await getCompanyApps(s, "kitchen");
        const { recipes, notPlanned, dishes } = await needsOf(s, q);
        return {
          may: mayWork(c) && apps.stock,
          stockOn: apps.stock,
          status: q.status,
          done: q.work != null,
          eventDay: q.eventDay,
          plans: [...recipes.entries()].map(([recipeId, r]) => ({ recipeId, name: r.name, servings: Math.ceil(r.servings) })),
          notPlanned,
          parkedOrder: dishes.size > 0 && q.eventDay != null && q.eventMinute != null,
          dishes: dishes.size,
          made: q.work ? { planIds: q.planIds, orderId: q.work.orderId, supplierOrderIds: q.work.supplierOrderIds } : null,
        };
      }),
    );
  });

  app.post("/quotes/:id/work", async (c) => {
    if (!mayWork(c)) return refuse(c);
    const ctx: ChangeContext = changeContext(c);
    const userId = c.get("member").userId;
    return c.json(
      await run(c, async (s) => {
        if (!(await getCompanyApps(s, "kitchen")).stock)
          throw new InputError("Switch Stock on under Apps first: planned batches and supplier orders are part of it.");
        const q = await getQuote(s, c.req.param("id"), { withCosts: false, today: today() });
        if (q.status !== "accepted") throw new InputError("Only a quote the customer accepted can be turned into work.");
        if (q.work || q.planIds.length) throw new InputError("This quote was turned into work already.");
        if (!q.eventDay) throw new InputError("Add the day of the event to the quote first.", "eventDay");
        const site = await s.selectFrom("sites").select(["id", "name", "time_zone"]).where("id", "=", q.siteId).executeTakeFirst();
        if (!site) throw new InputError("The site of this quote is gone.");
        const { recipes, notPlanned, dishes } = await needsOf(s, q);
        const notes: string[] = [];
        if (notPlanned.length) notes.push(`No planned batch for ${notPlanned.join(", ")}: no recipe to make.`);

        // 1. A planned batch for each recipe, on the day of the event.
        const planIds: string[] = [];
        for (const [recipeId, r] of recipes) {
          const plan = await createPlan(s, ctx, {
            recipeId,
            siteId: q.siteId,
            day: q.eventDay,
            servings: Math.ceil(r.servings),
            note: `For quote ${q.number}`,
          });
          planIds.push(plan.id);
        }

        // 2. Draft supplier orders for what those plans need: one per supplier, from the suggestions that name one of these plans.
        const supplierOrderIds: string[] = [];
        if (planIds.length) {
          const days = Math.max(0, Math.ceil((Date.parse(`${q.eventDay}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / DAY_MS));
          const lookAheadDays = Math.max(days, await getLookAheadDays(s));
          const suggestions = await orderSuggestions(s, { siteId: q.siteId, withPrices: false, lookAheadDays });
          for (const sug of suggestions) {
            const mine = sug.lines.filter((l) => l.plans.some((p) => planIds.includes(p.id)));
            if (!mine.length) continue;
            const lines = mine.flatMap((l) =>
              (l.picks.length ? l.picks : [{ packs: l.packs, packQty: l.packQty, packUnit: l.packUnit }]).map((p) => ({
                ingredientId: l.ingredientId,
                packs: p.packs,
                packQty: p.packQty,
                packUnit: p.packUnit,
              })),
            );
            supplierOrderIds.push(
              await createOrder(s, { siteId: q.siteId, vendorId: sug.vendorId, note: `For quote ${q.number}`, lines, userId }),
            );
          }
          if (!supplierOrderIds.length)
            notes.push(
              "Nothing to order: the stock already covers what the batches need, or the ingredients are not counted at this site.",
            );
        }

        // 3. A parked kitchen order for the dishes, waiting until a little before the event.
        let orderId: string | null = null;
        if (dishes.size && q.eventMinute != null) {
          const readyAt = localMoment(q.eventDay, q.eventMinute, site.time_zone);
          if (readyAt <= Date.now()) notes.push("No parked order: the event is already past.");
          else {
            const lines = [...dishes.entries()].flatMap(([menuItemId, d]) => {
              const out: { menuItemId: string; qty: number }[] = [];
              for (let left = Math.round(d.qty); left > 0; left -= 99) out.push({ menuItemId, qty: Math.min(left, 99) });
              return out;
            });
            try {
              await refuseWhereTillSigns(s, q.siteId);
              orderId = await bookOrder(s, {
                siteId: q.siteId,
                label: q.number,
                note: `Quote ${q.number}`,
                kind: q.service === "served" ? "dine_in" : "takeout",
                guests: q.guests,
                lines,
                readyAt,
                userId,
              });
            } catch (e) {
              if (!(e instanceof InputError)) throw e;
              notes.push(`No parked order: ${e.message}`);
            }
          }
        } else if (dishes.size) notes.push("No parked order: add the time of the event to the quote.");

        await markWork(s, q.id, { planIds, work: { orderId, supplierOrderIds } });
        return { planIds, orderId, supplierOrderIds, notes };
      }),
    );
  });
}

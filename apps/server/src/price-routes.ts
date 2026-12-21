import type { Hono } from "hono";
import {
  createIngredient,
  deleteIngredient,
  listIngredients,
  listVendors,
  groupTogether,
  listGroups,
  getAllergenDisplay,
  updateIngredient,
  createVendor,
  updateVendor,
  type IngredientInput,
  proposeNone,
  usedIn,
  turnDownProposal,
  mergeIngredients,
  mergePreview,
} from "@foodcost/kitchen";
import { memberNames } from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";

/** Most ingredients one save of "Add several" takes. */
const BULK_MAX = 200;

/** Price list: ingredients and vendors. */
export function priceRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, changeContext, run, body } = k;
  app.get("/ingredients", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    const list = await run(c, (s) => listIngredients(s, { withPrices: allowed(c, "price", "read") }));
    // Who saved an allergen list is shown by name, for people of this business only.
    const ids = [...new Set(list.flatMap((i) => [i.allergenCheck?.byUserId, i.proposal?.byUserId].filter((x): x is string => !!x)))];
    const names = await memberNames(db, c.get("member").companyId, ids);
    // Who checked and when is part of the allergen display (ADR 0028): nothing of it is sent while that is switched off.
    const display = await run(c, (s) => getAllergenDisplay(s));
    return c.json(
      list.map(({ allergenCheck: check, proposal, ...i }) =>
        display
          ? {
              ...i,
              proposal: proposal ? { by: proposal.byUserId ? (names.get(proposal.byUserId) ?? null) : null, at: proposal.at } : null,
              allergenCheck: check
                ? {
                    by: check.byUserId ? (names.get(check.byUserId) ?? null) : null,
                    at: check.at,
                    source: check.source,
                    recheckAt: check.recheckAt,
                  }
                : null,
            }
          : i,
      ),
    );
  });
  // Where an ingredient is used: routes through recipes to dishes. No prices; dishes only for whoever reads the menu.
  app.get("/ingredients/:id/used-in", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    const withDishes = allowed(c, "menu", "read");
    return c.json(await run(c, (s) => usedIn(s, c.req.param("id"), { withDishes })));
  });
  app.post("/ingredients", async (c) => {
    // Whoever may write recipes may add an ingredient by name (a cook who finds one missing). Without the right to
    // change prices only the name, category, kind and allergens are taken; price, pack, vendor and the rest are dropped.
    const prices = allowed(c, "price", "write");
    if (!prices && !allowed(c, "recipe", "write")) return refuse(c);
    const sent = await body<IngredientInput>(c);
    const input: IngredientInput = prices ? sent : { name: sent.name, category: sent.category, kind: sent.kind, allergens: sent.allergens };
    const ctx = changeContext(c);
    const id = await run(c, (s) => createIngredient(s, ctx, input, { mayConfirm: allowed(c, "allergen", "confirm") }));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  /** Several ingredients in one save (one batch, so one Undo takes them all back); all or none, and a refusal names the line. */
  app.post("/ingredients/bulk", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const sent = await body<{ items?: IngredientInput[] }>(c);
    const items = sent.items ?? [];
    if (items.length === 0) throw new InputError("Add at least one ingredient.", "items");
    if (items.length > BULK_MAX) throw new InputError(`Add at most ${BULK_MAX} ingredients at a time.`, "items");
    const ctx = changeContext(c);
    const mayConfirm = allowed(c, "allergen", "confirm");
    const ids = await run(c, async (s) => {
      const made: string[] = [];
      for (const [n, item] of items.entries()) {
        try {
          made.push(await createIngredient(s, ctx, item, { mayConfirm }));
        } catch (e) {
          if (e instanceof InputError) throw new InputError(`Line ${n + 1}${item.name ? ` (${item.name})` : ""}: ${e.message}`, "items");
          throw e;
        }
      }
      return made;
    });
    return c.json({ ids, batchId: ctx.batchId }, 201);
  });
  app.patch("/ingredients/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<Partial<IngredientInput>>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updateIngredient(s, ctx, c.req.param("id"), input, { mayConfirm: allowed(c, "allergen", "confirm") }));
    return c.json({ batchId: ctx.batchId });
  });
  // A cook says an unchecked ingredient contains none; someone who may confirm allergens looks (ADR 0028). Only a note.
  app.post("/ingredients/:id/allergen-proposal", async (c) => {
    if (!allowed(c, "recipe", "write")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => proposeNone(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId }, 201);
  });
  app.delete("/ingredients/:id/allergen-proposal", async (c) => {
    if (!allowed(c, "allergen", "confirm")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => turnDownProposal(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  // Two ingredients that are the same thing written twice: a look first (counts only), then the merge, one undoable save.
  app.post("/ingredients/merge", async (c) => {
    if (!allowed(c, "price", "write") || !allowed(c, "recipe", "write")) return refuse(c);
    const input = await body<{ keepId?: string; removeId?: string; preview?: boolean }>(c);
    if (input.preview) return c.json(await run(c, (s) => mergePreview(s, input.keepId, input.removeId)));
    const ctx = changeContext(c);
    const done = await run(c, (s) => mergeIngredients(s, ctx, input as { keepId: string; removeId: string }));
    return c.json({ ...done, batchId: ctx.batchId });
  });
  app.delete("/ingredients/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const ctx = changeContext(c);
    const out = await run(c, (s) => deleteIngredient(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId, archived: out?.archived ?? false });
  });

  // Vendors are price information: cooks never see them.
  app.get("/vendors", async (c) => {
    if (!allowed(c, "price", "read")) return refuse(c);
    return c.json(await run(c, (s) => listVendors(s, { includeArchived: c.req.query("archived") === "1" })));
  });
  app.post("/vendors", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<Parameters<typeof createVendor>[2]>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => createVendor(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.patch("/vendors/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<Parameters<typeof updateVendor>[3]>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updateVendor(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });

  // Ingredients that are the same product from different suppliers (supplier statistics, phase 2).
  app.get("/groups", async (c) => {
    if (!allowed(c, "price", "read")) return refuse(c);
    return c.json(await run(c, (s) => listGroups(s)));
  });
  app.post("/groups", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<{ name: string; ingredientIds: string[] }>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => groupTogether(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
}

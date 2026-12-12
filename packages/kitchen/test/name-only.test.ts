import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, getRecipe, listIngredients, saveRecipe, updateIngredient } from "../src/index.ts";

/* An ingredient needs only a name (hardening plan 2.1): the rest is optional, and what is missing says so downstream. */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `name-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`an ingredient with only a name on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);

    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "a",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
    }, 30_000);
    afterAll(async () => close?.());

    it("is saved with no price, pack, allergens or nutrition, and a new name alone changes nothing else", async () => {
      await a(async (s) => {
        ids.saffron = await createIngredient(s, ctx(), { name: "Saffron" });
        const row = await s.selectFrom("ingredients").selectAll().where("id", "=", ids.saffron!).executeTakeFirstOrThrow();
        expect([row.pack_price_cents, row.pack_qty, row.pack_unit, row.vendor_id, row.allergens, row.nutrition]).toEqual([
          null,
          null,
          null,
          null,
          null,
          null,
        ]);
        // With everything filled in, a rename leaves the four as they were.
        ids.flour = await createIngredient(s, ctx(), {
          name: "Flour",
          pack: { priceCents: 3000, qty: 25, unit: "kg" },
          allergens: { contains: ["gluten"], mayContain: [], diet: [] },
          nutrition: { energyKcal: 350 },
        });
        const before = await s.selectFrom("ingredients").selectAll().where("id", "=", ids.flour!).executeTakeFirstOrThrow();
        await updateIngredient(s, ctx(), ids.flour!, { name: "Plain flour" });
        const after = await s.selectFrom("ingredients").selectAll().where("id", "=", ids.flour!).executeTakeFirstOrThrow();
        expect(after.name).toBe("Plain flour");
        for (const k of ["pack_price_cents", "pack_qty", "pack_unit", "allergens", "nutrition"] as const)
          expect(after[k], k).toEqual(before[k]);
        expect(after.allergens).not.toBeNull();
      });
    });

    it("makes a recipe's cost incomplete, naming it, instead of counting it as free", async () => {
      // 200 g of flour at 3000 c per 25 kg (120 c per kg) is 24 c; 1 g of saffron has no price.
      const id = await a((s) =>
        saveRecipe(s, ctx(), {
          name: "Saffron bread",
          servings: 1,
          lines: [
            { ingredientId: ids.flour!, qty: 200, unit: "g" },
            { ingredientId: ids.saffron!, qty: 1, unit: "g" },
          ],
        }),
      );
      const r = (await a((s) => getRecipe(s, id, { withCosts: true })))!;
      expect(r.totals).toMatchObject({ totalCents: 24, incompleteLines: 1 });
      const saffron = r.lines.find((l) => l.name === "Saffron")!;
      expect(saffron.costCents ?? null).toBeNull();
      expect(saffron.problem).toBeDefined();
      expect(r.lines.find((l) => l.name === "Plain flour")!.costCents).toBe(24);
    });

    it("is listed with its price missing, so a screen can say so", async () => {
      const list = await a((s) => listIngredients(s, { withPrices: true }));
      expect(list.find((i) => i.name === "Saffron")!.pack).toEqual({ priceCents: null, qty: null, unit: null });
    });
  });
}

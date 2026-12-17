import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, saveRecipe } from "@foodcost/kitchen";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/* "Replace everything" removes a recipe only here, and the plans of a recipe go with it outside the history: such a recipe stays. */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `r${++n}` });
const company = { id: "a", name: "Business a", currency: "EUR", pricesIncludeTax: true };

for (const target of TARGETS) {
  describe(`replacing everything while plans exist, on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;

    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "Business a",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await admin.kysely
        .insertInto("sites")
        .values({
          id: "site-a",
          company_id: "a",
          name: "Main",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          clock_rules: null,
          archived_at: null,
          created_at: 1,
        })
        .execute();
    }, 30_000);
    afterAll(async () => close?.());

    it("keeps a recipe only here that has a plan, with its plan, and says so", async () => {
      const salt = await withCompany(db, "a", (s) => createIngredient(s, ctx(), { name: "Salt" }));
      await withCompany(db, "a", (s) =>
        saveRecipe(s, ctx(), { name: "Brine", servings: 1, lines: [{ ingredientId: salt, qty: 10, unit: "g" }] }),
      );
      const b = await decodeBackup(await encodeBackup(await withCompany(db, "a", (s) => gatherBackup(s, company, sealer)), ""), []);
      // Since the backup: a recipe, a plan for it, and a recipe without one.
      const gravy = await withCompany(db, "a", (s) =>
        saveRecipe(s, ctx(), { name: "Gravy", servings: 1, lines: [{ ingredientId: salt, qty: 5, unit: "g" }] }),
      );
      await withCompany(db, "a", (s) =>
        saveRecipe(s, ctx(), { name: "Stock", servings: 1, lines: [{ ingredientId: salt, qty: 1, unit: "g" }] }),
      );
      await withCompany(db, "a", (s) =>
        s
          .insertInto("production_plans", {
            id: "plan-g",
            recipe_id: gravy,
            site_id: "site-a",
            day: "2026-12-20",
            servings: 10,
            status: "open",
            note: null,
            created_at: 9,
            created_by: "u1",
            closed_at: null,
            staff_id: null,
            assignment_id: null,
            task_parts: null,
          })
          .execute(),
      );
      await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      const result = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "replace", defaultChoice: "backup" }, sealer));
      expect(result.removed).toEqual({ recipe: 1 });
      expect(result.skipped).toEqual([
        "1 of the recipes that the backup does not have was kept: something this backup does not cover still uses it.",
      ]);
      const names = await withCompany(db, "a", (s) => s.selectFrom("recipes").select("name").orderBy("name").execute());
      expect(names.map((r) => r.name)).toEqual(["Brine", "Gravy"]);
      const plans = await withCompany(db, "a", (s) => s.selectFrom("production_plans").select("id").execute());
      expect(plans.map((r) => r.id)).toEqual(["plan-g"]);
    });
  });
}

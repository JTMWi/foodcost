import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, groupTogether, saveMenuItem, saveRecipe, usedIn } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `used-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`where an ingredient is used on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const routes = async (id: string, withDishes = true) =>
      (await withCompany(db, "u", (s) => usedIn(s, id, { withDishes }))).routes.map((r) => r.steps.map((x) => x.name).join(" → "));

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "u",
          name: "u",
          slug: "u",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await withCompany(db, "u", async (s) => {
        ids.cilantro = await createIngredient(s, ctx(), { name: "Cilantro" });
        ids.lime = await createIngredient(s, ctx(), { name: "Lime" });
        ids.dip = await saveRecipe(s, ctx(), {
          name: "Chipotle dip",
          servings: 4,
          lines: [{ ingredientId: ids.cilantro!, qty: 10, unit: "g" }],
        });
        ids.salsa = await saveRecipe(s, ctx(), {
          name: "Salsa",
          servings: 4,
          lines: [
            { ingredientId: ids.cilantro!, qty: 5, unit: "g" },
            { ingredientId: ids.lime!, qty: 1, unit: "each" },
          ],
        });
        ids.mix = await saveRecipe(s, ctx(), { name: "Dip mix", servings: 4, lines: [{ subRecipeId: ids.dip!, qty: 1 }] });
        ids.nachos = await saveMenuItem(s, ctx(), {
          name: "Snacks - nachos",
          prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
          components: [{ recipeId: ids.dip!, qty: 1 }],
        });
        ids.garnish = await saveMenuItem(s, ctx(), {
          name: "Garnish",
          prices: [{ channel: "dine_in", priceCents: 100, vatPercent: 12 }],
          components: [{ ingredientId: ids.cilantro!, qty: 5, unit: "g" }],
        });
      });
    }, 30_000);
    afterAll(() => close());

    it("shows each whole route on one line, a recipe in no dish as a row of its own", async () => {
      expect(await routes(ids.cilantro!)).toEqual(["Chipotle dip → Dip mix", "Chipotle dip → Snacks - nachos", "Garnish", "Salsa"]);
      expect(await routes(ids.lime!)).toEqual(["Salsa"]);
    });

    it("leaves dishes out for someone who may not read the menu", async () => {
      expect(await routes(ids.cilantro!, false)).toEqual(["Chipotle dip → Dip mix", "Salsa"]);
    });

    it("counts a group line for the group's usual ingredient", async () => {
      await withCompany(db, "u", async (s) => {
        const other = await createIngredient(s, ctx(), { name: "Parsley" });
        const group = await groupTogether(s, ctx(), { name: "Herb, any", ingredientIds: [ids.lime!, other] });
        await saveRecipe(s, ctx(), { name: "Herb oil", servings: 1, lines: [{ groupId: group, qty: 3, unit: "g" }] });
      });
      const found = await routes(ids.lime!);
      expect(found).toEqual(["Herb oil", "Salsa"]);
    });

    it("answers nothing for an ingredient nobody uses", async () => {
      const id = await withCompany(db, "u", (s) => createIngredient(s, ctx(), { name: "Saffron" }));
      expect(await routes(id)).toEqual([]);
    });
  });
}

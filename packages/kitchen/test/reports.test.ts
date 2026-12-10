import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, menuReport, recipeReport, saveMenuItem, saveRecipe, toCsv } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `r-${++n}`, now: 1_765_000_000_000 });
const settings = { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 } };

describe("CSV", () => {
  it("quotes, neutralises formulas and follows the decimal comma", () => {
    const r = {
      columns: [
        ["a", "Name"],
        ["b", "Cost"],
        ["c", "Ok"],
      ] as [string, string][],
      rows: [
        { a: '=HYPERLINK("x")', b: 1.5, c: true },
        { a: "Soup; hot", b: null, c: false },
      ],
    };
    expect(toCsv(r)).toBe('﻿Name,Cost,Ok\r\n"\'=HYPERLINK(""x"")",1.5,yes\r\nSoup; hot,,no\r\n');
    expect(toCsv(r, true)).toBe('﻿Name;Cost;Ok\r\n"\'=HYPERLINK(""x"")";1,5;yes\r\n"Soup; hot";;no\r\n');
  });
});

for (const target of TARGETS) {
  describe(`cost reports on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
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
      await withCompany(db, "a", async (s) => {
        const flour = await createIngredient(s, ctx(), {
          name: "Flour",
          pack: { priceCents: 120, qty: 1, unit: "kg" },
          allergens: { contains: ["gluten"], mayContain: [], diet: ["vegan"] },
        });
        const base = await saveRecipe(s, ctx(), {
          name: "Pizza base",
          servings: 4,
          lines: [{ ingredientId: flour, qty: 1000, unit: "g" }],
        });
        await saveMenuItem(s, ctx(), {
          name: "Focaccia",
          prices: [
            { channel: "dine_in", priceCents: 336, vatPercent: 12 },
            { channel: "takeaway", priceCents: 318, vatPercent: 6 },
          ],
          components: [{ recipeId: base, qty: 1 }],
        });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("has a row per recipe and per dish and channel", async () => {
      const r = await withCompany(db, "a", (s) => recipeReport(s));
      expect(r.rows).toEqual([
        {
          name: "Pizza base",
          servings: 4,
          totalCost: 1.2,
          costPerServing: 0.3,
          incomplete: false,
          contains: "Cereals containing gluten",
          mayContain: "",
          notChecked: "",
          vegetarian: "yes",
          vegan: "yes",
        },
      ]);
      const m = await withCompany(db, "a", (s) => menuReport(s, { pricesIncludeTax: true, settings }));
      expect(m.rows.map((x) => [x.channel, x.netPrice, x.foodCostPercent, x.meetsTarget])).toEqual([
        ["Dine in", 3, 10, true],
        ["Takeaway", 3, 10, true],
      ]);
    });
  });
}

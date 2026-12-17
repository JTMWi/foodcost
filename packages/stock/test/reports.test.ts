import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, saveMenuItem, saveRecipe, toCsv } from "@foodcost/kitchen";
import {
  createLocation,
  finishStocktake,
  lastTwoStocktakes,
  recordCount,
  recordUsage,
  startStocktake,
  stockValueReport,
  trackItem,
  usageReport,
  usageTable,
  valueTable,
  wasteReport,
  wasteTable,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `reports-${++n}`, now: Date.now() });
const pause = () => new Promise((r) => setTimeout(r, 5));

for (const target of TARGETS) {
  describe(`stock numbers on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    // Every moment in the story is a fixed step after `base`, so the windows are exact.
    const base = Date.now() - 1_000_000;

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"]) {
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: c,
            slug: c,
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
            id: `site-${c}`,
            company_id: c,
            name: "Main",
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            archived_at: null,
            created_at: 1,
          })
          .execute();
      }
      await a(async (s) => {
        // Flour 2 €/kg, butter 10 €/kg. A loaf takes 500 g flour and 100 g butter; toast is one loaf's worth.
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 200, qty: 1, unit: "kg" } });
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", pack: { priceCents: 1000, qty: 1, unit: "kg" } });
        ids.bread = await saveRecipe(s, ctx(), {
          name: "Bread",
          servings: 1,
          lines: [
            { ingredientId: ids.flour!, qty: 500, unit: "g" },
            { ingredientId: ids.butter!, qty: 100, unit: "g" },
          ],
        });
        ids.toast = await saveMenuItem(s, ctx(), {
          name: "Toast",
          prices: [{ channel: "dine_in", priceCents: 500, vatPercent: 12 }],
          components: [{ recipeId: ids.bread!, qty: 1 }],
        });
        ids.dry = await createLocation(s, ctx(), { name: "Dry store" });
        ids.kitchen = await createLocation(s, ctx(), { name: "Kitchen" });
        ids.fridge = await createLocation(s, ctx(), { name: "Fridge" });
        ids.flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour!, unit: "kg", locationIds: [ids.dry!, ids.kitchen!] });
        ids.butterItem = await trackItem(s, ctx(), { ingredientId: ids.butter!, unit: "kg", locationIds: [ids.fridge!] });
      });

      const count = (item: string, loc: string, qty: number, at: number, stocktakeId: string) =>
        a((s) => recordCount(s, { itemId: ids[item]!, locationId: ids[loc]!, qty, userId: "u1", at: base + at, stocktakeId }));
      const first = (await a((s) => startStocktake(s, { userId: "u1" }))).stocktake.id;
      ids.first = first;
      await count("flourItem", "dry", 10, 10, first);
      await count("flourItem", "kitchen", 2, 20, first);
      await count("butterItem", "fridge", 3, 30, first);
      await a((s) => finishStocktake(s, { id: first, userId: "u1" }));

      await a(async (s) => {
        // Before the kitchen was counted: not part of the period.
        await recordUsage(s, {
          kind: "received",
          ingredientId: ids.flour!,
          qty: 1,
          unit: "kg",
          locationId: ids.kitchen!,
          userId: "u1",
          at: base + 15,
        });
        await recordUsage(s, {
          kind: "received",
          ingredientId: ids.flour!,
          qty: 25,
          unit: "kg",
          locationId: ids.dry!,
          userId: "u1",
          at: base + 100,
        });
        await recordUsage(s, { kind: "made", recipeId: ids.bread!, qty: 10, userId: "u1", at: base + 300 });
        await recordUsage(s, { kind: "sold", menuItemId: ids.toast!, qty: 2, userId: "u1", at: base + 350 });
        await recordUsage(s, {
          kind: "wasted",
          ingredientId: ids.flour!,
          qty: 1,
          unit: "kg",
          reason: "Spoiled",
          locationId: ids.kitchen!,
          userId: "u1",
          at: base + 400,
        });
        await recordUsage(s, { kind: "sold", menuItemId: ids.toast!, qty: 100, userId: "u1", at: base + 450, training: true });
        await recordUsage(s, {
          kind: "wasted",
          ingredientId: ids.butter!,
          qty: 300,
          unit: "g",
          reason: "Expired",
          userId: "u1",
          at: base + 500,
        });
      });

      await pause();
      const second = (await a((s) => startStocktake(s, { userId: "u1" }))).stocktake.id;
      ids.second = second;
      await count("flourItem", "dry", 25, 600, second);
      await count("flourItem", "kitchen", 2.5, 610, second);
      await count("butterItem", "fridge", 1.5, 620, second);
      await a((s) => finishStocktake(s, { id: second, userId: "u1" }));
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("works out usage between two stocktakes, what the records explain, and the rest in money", async () => {
      expect(await a((s) => lastTwoStocktakes(s))).toEqual([ids.first, ids.second]);
      const u = await a((s) => usageReport(s, { fromId: ids.first!, toId: ids.second! }));
      // Flour: 12 + 25 - 27.5 = 9.5 kg used. 10 loaves + 2 toasts = 6 kg, 1 kg thrown away, 2.5 kg (€5.00) unexplained.
      // Butter: 3 - 1.5 = 1.5 kg used. 1.2 kg in bread and toast, 0.3 kg thrown away, nothing unexplained.
      // The 1 kg delivered before the kitchen count and the 100 training toasts don't count.
      expect(u.items.map((l) => [l.name, l.opening, l.received, l.closing, l.used, l.expected, l.wasted, l.gap, l.gapCents])).toEqual([
        ["Flour", 12, 25, 27.5, 9.5, 6, 1, 2.5, 500],
        ["Butter", 3, 0, 1.5, 1.5, 1.2, 0.3, 0, 0],
      ]);
      expect([u.usedCents, u.expectedCents, u.wastedCents, u.gapCents]).toEqual([3400, 2400, 500, 500]);
      expect(u.notInBoth).toEqual([]);
      await expect(a((s) => usageReport(s, { fromId: ids.second!, toId: ids.first! }))).rejects.toThrow(/before the second/);
      await expect(withCompany(db, "b", (s) => usageReport(s, { fromId: ids.first!, toId: ids.second! }))).rejects.toThrow(/doesn't exist/);

      const csv = toCsv(usageTable(u));
      expect(csv.split("\r\n")[0]).toBe(
        "﻿Item,Unit,First count,Came in,Second count,Used,Recipes and sales say,Thrown away,Not accounted for,Used value,Not accounted for value",
      );
      expect(csv.split("\r\n")[1]).toBe("Flour,kg,12,25,27.5,9.5,6,1,2.5,19,5");
    });

    it("adds up stock thrown away per reason, and the stock's worth per place", async () => {
      const w = await a((s) => wasteReport(s, { from: "2000-01-01", to: "2100-12-31" }));
      expect(w.reasons.map((r) => [r.reason, r.times, r.valueCents, r.items.map((i) => [i.name, i.qty, i.unit])])).toEqual([
        ["Expired", 1, 300, [["Butter", 0.3, "kg"]]],
        ["Spoiled", 1, 200, [["Flour", 1, "kg"]]],
      ]);
      expect(w.valueCents).toBe(500);
      expect(toCsv(wasteTable(w)).split("\r\n")[0]).toBe("﻿Reason,Item,Quantity,Unit,Value");
      await expect(a((s) => wasteReport(s, { from: "2026-02-01", to: "2026-01-01" }))).rejects.toThrow(/before the last/);
      expect((await a((s) => wasteReport(s, { from: "2001-01-01", to: "2001-01-31" }))).reasons).toEqual([]);

      const v = await a((s) => stockValueReport(s));
      expect(v.sites[0]!.locations.map((l) => [l.name, l.valueCents])).toEqual([
        ["Dry store", 5000],
        ["Kitchen", 500],
        ["Fridge", 1500],
      ]);
      expect(v.valueCents).toBe(7000);
      expect(toCsv(valueTable(v)).split("\r\n")[1]).toBe("Main,Dry store,Flour,25,kg,50");
      expect((await withCompany(db, "b", (s) => stockValueReport(s))).valueCents).toBe(0);
    });
  });
}

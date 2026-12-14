import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createGroup, createIngredient, saveMenuItem, saveRecipe } from "@foodcost/kitchen";
import { createLocation, getStock, recordCount, recordUsage, trackItem } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `usage-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`stock taken off on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const level = async (item: string, loc: string) =>
      (await withCompany(db, "a", (s) => getStock(s))).items.find((i) => i.id === ids[item])!.levels[ids[loc]!];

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
      await withCompany(db, "a", async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour" });
        ids.cheese = await createIngredient(s, ctx(), { name: "Mozzarella" });
        ids.basil = await createIngredient(s, ctx(), { name: "Basil" });
        ids.eggs = await createIngredient(s, ctx(), { name: "Eggs" });
        ids.oil = await createGroup(s, ctx(), { name: "Olive oil" });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.dry = await createLocation(s, ctx(), { name: "Dry store" });
        ids.flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour!, unit: "kg", locationIds: [ids.cooler!, ids.dry!] });
        ids.cheeseItem = await trackItem(s, ctx(), { ingredientId: ids.cheese!, unit: "kg", locationIds: [ids.cooler!] });
        ids.eggItem = await trackItem(s, ctx(), { ingredientId: ids.eggs!, unit: "each", locationIds: [ids.cooler!] });
        await recordCount(s, { itemId: ids.flourItem!, locationId: ids.cooler!, qty: 0.3, userId: "u1" });
        await recordCount(s, { itemId: ids.flourItem!, locationId: ids.dry!, qty: 10, userId: "u1" });
        await recordCount(s, { itemId: ids.cheeseItem!, locationId: ids.cooler!, qty: 0.5, userId: "u1" });
        await recordCount(s, { itemId: ids.eggItem!, locationId: ids.cooler!, qty: 30, userId: "u1" });
        ids.base = await saveRecipe(s, ctx(), {
          name: "Pizza base",
          servings: 4,
          lines: [
            { ingredientId: ids.flour!, qty: 1000, unit: "g" },
            { groupId: ids.oil!, qty: 40, unit: "ml" },
            { ingredientId: ids.eggs!, qty: 50, unit: "g" },
          ],
        });
        ids.pizza = await saveMenuItem(s, ctx(), {
          name: "Pizza margherita",
          prices: [{ channel: "dine_in", priceCents: 1200, vatPercent: 12 }],
          components: [
            { recipeId: ids.base!, qty: 1 },
            { ingredientId: ids.cheese!, qty: 125, unit: "g" },
            { ingredientId: ids.basil!, qty: 2, unit: "g" },
          ],
        });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("takes a sold dish off stock, location by location, and reports what it couldn't", async () => {
      const eventId = crypto.randomUUID();
      const r = await withCompany(db, "a", (s) =>
        recordUsage(s, { kind: "sold", menuItemId: ids.pizza!, qty: 6, userId: "u1", staffId: "staff-1", channel: "dine_in", eventId }),
      );
      expect(r.duplicate).toBe(false);
      // 6 pizzas = 1.5 bases' worth of 4 = 1.5 kg flour: 0.3 from the cooler (listed first), 1.2 from the dry store.
      expect(r.moves.map((m) => [m.name, m.locationId, m.qty])).toEqual([
        ["Flour", ids.cooler, 0.3],
        ["Flour", ids.dry, 1.2],
        ["Mozzarella", ids.cooler, 0.5],
      ]);
      expect(r.short).toEqual([{ itemId: ids.cheeseItem, name: "Mozzarella", qty: 0.25, unit: "kg" }]);
      expect(r.skipped.map((x) => [x.name, x.reason]).sort()).toEqual([
        ["Basil", "not_tracked"],
        ["Eggs", "units_differ"],
        ["Olive oil", "group_without_default"],
      ]);
      expect(await level("flourItem", "cooler")).toBe(0);
      expect(await level("flourItem", "dry")).toBe(8.8);
      expect(await level("cheeseItem", "cooler")).toBe(0);

      const again = await withCompany(db, "a", (s) =>
        recordUsage(s, { kind: "sold", menuItemId: ids.pizza!, qty: 6, userId: "u1", eventId }),
      );
      expect(again.duplicate).toBe(true);
      expect(await level("flourItem", "dry")).toBe(8.8);

      const ev = await withCompany(db, "a", (s) => s.selectFrom("events").selectAll().where("id", "=", eventId).executeTakeFirstOrThrow());
      expect(ev.type).toBe("sale.recorded");
      expect(JSON.parse(ev.payload)).toMatchObject({
        menuItemId: ids.pizza,
        qty: 6,
        channel: "dine_in",
        staffId: "staff-1",
        short: [{ qty: 0.25 }],
      });
    });

    it("records made and thrown away, and leaves stock alone for training", async () => {
      await withCompany(db, "a", async (s) => {
        const made = await recordUsage(s, { kind: "made", recipeId: ids.base!, qty: 2, userId: "u1" });
        expect(made.moves).toEqual([expect.objectContaining({ name: "Flour", locationId: ids.dry, qty: 0.5 })]);
        await recordUsage(s, {
          kind: "wasted",
          ingredientId: ids.flour!,
          qty: 300,
          unit: "g",
          note: "Damp bag",
          userId: "u1",
          reason: "Other",
        });
        await recordUsage(s, { kind: "sold", menuItemId: ids.pizza!, qty: 4, userId: "u1", training: true });
      });
      expect(await level("flourItem", "dry")).toBe(8);
      const types = await withCompany(db, "a", (s) =>
        s
          .selectFrom("events")
          .select(["type", "training"])
          .where("type", "in", ["production.made", "stock.wasted", "sale.recorded"])
          .orderBy("seq")
          .execute(),
      );
      expect(types.map((t) => `${t.type}:${t.training}`)).toEqual([
        "sale.recorded:0",
        "production.made:0",
        "stock.wasted:0",
        "sale.recorded:1",
      ]);
    });

    it("puts a delivery on the chosen or the first location", async () => {
      const before = await level("flourItem", "dry");
      await withCompany(db, "a", async (s) => {
        const r = await recordUsage(s, { kind: "received", ingredientId: ids.flour!, qty: 25, unit: "kg", userId: "u1" });
        expect(r.moves).toEqual([expect.objectContaining({ locationId: ids.cooler, qty: 25, unit: "kg" })]);
        await recordUsage(s, { kind: "received", ingredientId: ids.flour!, qty: 500, unit: "g", locationId: ids.dry!, userId: "u1" });
        const skipped = await recordUsage(s, { kind: "received", ingredientId: ids.basil!, qty: 1, unit: "kg", userId: "u1" });
        expect(skipped.skipped).toEqual([expect.objectContaining({ reason: "not_tracked" })]);
        await expect(recordUsage(s, { kind: "received", recipeId: ids.base!, qty: 1, userId: "u1" })).rejects.toMatchObject({
          field: "ingredientId",
        });
      });
      expect(await level("flourItem", "dry")).toBe(before! + 0.5);
      const ev = await withCompany(db, "a", (s) => s.selectFrom("events").select("type").where("type", "=", "stock.received").execute());
      expect(ev.length).toBe(3);
    });

    it("refuses unclear input and other companies' dishes", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(recordUsage(s, { kind: "made", menuItemId: ids.pizza!, qty: 1, userId: "u1" })).rejects.toThrow(
          /recipe that was made/,
        );
        await expect(recordUsage(s, { kind: "sold", recipeId: ids.base!, qty: 1, userId: "u1" })).rejects.toThrow(/dish that was sold/);
        await expect(recordUsage(s, { kind: "sold", menuItemId: ids.pizza!, qty: 0, userId: "u1" })).rejects.toThrow(/above 0/);
        await expect(recordUsage(s, { kind: "wasted", ingredientId: ids.flour!, qty: 1, userId: "u1" })).rejects.toThrow(
          /why it was thrown away/,
        );
        await expect(
          recordUsage(s, { kind: "wasted", ingredientId: ids.flour!, recipeId: ids.base!, qty: 1, userId: "u1", reason: "Other" }),
        ).rejects.toThrow(/one recipe/);
        await expect(
          recordUsage(s, { kind: "wasted", ingredientId: ids.flour!, qty: 1, unit: "bag", userId: "u1", reason: "Other" }),
        ).rejects.toThrow(/unit/);
        await expect(recordUsage(s, { kind: "sold", menuItemId: ids.pizza!, qty: 1, userId: "u1", eventId: "x" })).rejects.toThrow(
          /not valid/,
        );
      });
      await expect(
        withCompany(db, "b", (s) => recordUsage(s, { kind: "sold", menuItemId: ids.pizza!, qty: 1, userId: "u9" })),
      ).rejects.toThrow(/isn't on the menu/);
    });

    it("loses no movement when many arrive at once, and records a repeated event id once", async () => {
      await withCompany(db, "a", (s) => recordCount(s, { itemId: ids.eggItem!, locationId: ids.cooler!, qty: 30, userId: "u1" }));
      await Promise.all(
        Array.from({ length: 10 }, () =>
          withCompany(db, "a", (s) =>
            recordUsage(s, { kind: "wasted", ingredientId: ids.eggs!, qty: 1, unit: "each", userId: "u1", reason: "Other" }),
          ),
        ),
      );
      expect(await level("eggItem", "cooler")).toBe(20);
      const eventId = crypto.randomUUID();
      const twice = await Promise.all(
        [1, 2].map(() =>
          withCompany(db, "a", (s) =>
            recordUsage(s, { kind: "wasted", ingredientId: ids.eggs!, qty: 1, unit: "each", userId: "u1", reason: "Other", eventId }),
          ),
        ),
      );
      expect(twice.map((r) => r.duplicate).sort()).toEqual([false, true]);
      expect(await level("eggItem", "cooler")).toBe(19);
    });

    it("takes two first deliveries into a new place at once", async () => {
      const pantry = await withCompany(db, "a", (s) => createLocation(s, ctx(), { name: "Pantry" }));
      ids.pantry = pantry;
      await Promise.all(
        [1, 2].map(() =>
          withCompany(db, "a", (s) =>
            recordUsage(s, { kind: "received", ingredientId: ids.eggs!, qty: 6, unit: "each", locationId: pantry, userId: "u1" }),
          ),
        ),
      );
      expect(await level("eggItem", "pantry")).toBe(12);
    });

    it("takes spoons and pieces off stock kept in kilos, through what the ingredient weighs", async () => {
      await withCompany(db, "a", async (s) => {
        ids.sugar = await createIngredient(s, ctx(), { name: "Sugar", nutrition: { gramsPerMl: 0.85 } });
        ids.sugarItem = await trackItem(s, ctx(), { ingredientId: ids.sugar!, unit: "kg", locationIds: [ids.dry!] });
        await recordCount(s, { itemId: ids.sugarItem!, locationId: ids.dry!, qty: 2, userId: "u1" });
        ids.syrup = await saveRecipe(s, ctx(), { name: "Syrup", servings: 1, lines: [{ ingredientId: ids.sugar!, qty: 1, unit: "cup" }] });
      });
      const r = await withCompany(db, "a", (s) => recordUsage(s, { kind: "made", recipeId: ids.syrup!, qty: 2, userId: "u1" }));
      expect(r.skipped).toEqual([]);
      // 2 x 1 cup = 473.176 ml x 0.85 g/ml = 402.1996 g = 0.4022 kg (stock is kept to four decimals)
      expect(r.moves.map((m) => [m.name, m.qty, m.unit])).toEqual([["Sugar", 0.4022, "kg"]]);
      expect(await level("sugarItem", "dry")).toBe(1.5978);
    });
  });
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { addPack, createIngredient, createVendor, deleteRecipe, saveRecipe, setOptions, updateVendor } from "@foodcost/kitchen";
import {
  cancelPlan,
  finishPlan,
  getStock,
  planEventId,
  recordUsage,
  createLocation,
  createOrder,
  createPlan,
  listPlans,
  markOrdered,
  orderSuggestions,
  recordCount,
  siteToday,
  trackItem,
  updatePlan,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `plans-${++n}`, now: Date.now() });
const NOW = Date.UTC(2026, 11, 14, 10, 0); // Monday 14 Dec 2026, 11:00 in Brussels
const day = (offset: number) => new Date(Date.UTC(2026, 11, 14) + offset * 86_400_000).toISOString().slice(0, 10);

for (const target of TARGETS) {
  describe(`production plans on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const lines = async (opts: { lookAheadDays?: number } = {}) =>
      (await a((s) => orderSuggestions(s, { now: NOW, ...opts }))).flatMap((g) => g.lines);
    const line = async (name: string) => (await lines()).find((l) => l.name === name);

    beforeAll(async () => {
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
          archived_at: null,
          created_at: 1,
        })
        .execute();
      await a(async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 100, qty: 1, unit: "kg" } });
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", pack: { priceCents: 300, qty: 250, unit: "g" } });
        ids.salt = await createIngredient(s, ctx(), { name: "Salt", pack: { priceCents: 50, qty: 1, unit: "kg" } });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        // Flour: at least 2 kg, up to 5 kg. Butter has no minimum, so it is only ordered for plans. Salt is never in a plan.
        ids.flourItem = await trackItem(s, ctx(), {
          ingredientId: ids.flour!,
          unit: "g",
          minQty: 2000,
          parQty: 5000,
          locationIds: [ids.cooler!],
        });
        ids.butterItem = await trackItem(s, ctx(), { ingredientId: ids.butter!, unit: "g", locationIds: [ids.cooler!] });
        ids.saltItem = await trackItem(s, ctx(), {
          ingredientId: ids.salt!,
          unit: "g",
          minQty: 100,
          parQty: 200,
          locationIds: [ids.cooler!],
        });
        for (const [item, qty] of [
          ["flourItem", 3000],
          ["butterItem", 150],
          ["saltItem", 150],
        ] as const)
          await recordCount(s, { itemId: ids[item]!, locationId: ids.cooler!, qty, userId: "u1" });
        // Pasta: 4 servings take 400 g flour and 100 g butter.
        ids.pasta = await saveRecipe(s, ctx(), {
          name: "Pasta",
          servings: 4,
          lines: [
            { ingredientId: ids.flour!, qty: 400, unit: "g" },
            { ingredientId: ids.butter!, qty: 100, unit: "g" },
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

    it("keeps plans as rows, validated, and marks an open plan whose day has passed", async () => {
      const site = { time_zone: "Europe/Brussels", business_day_starts_minute: 300 };
      expect(siteToday(site, NOW)).toBe(day(0));
      // Before 05:00 the business day is still the day before.
      expect(siteToday(site, Date.UTC(2026, 11, 14, 3, 0))).toBe(day(-1));
      await expect(a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: "tomorrow", servings: 4 }))).rejects.toThrow(/day/);
      await expect(a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(1), servings: 0 }))).rejects.toThrow(/servings/);
      await expect(a((s) => createPlan(s, ctx(), { recipeId: "nope", day: day(1), servings: 4 }))).rejects.toThrow(/recipe/);
      const p = await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(-1), servings: 4, note: "  for   Sunday " }));
      expect(await a((s) => listPlans(s, { now: NOW }))).toMatchObject([
        { id: p.id, day: day(-1), servings: 4, note: "for Sunday", overdue: true },
      ]);
      await a((s) => updatePlan(s, ctx(), p.id, { day: day(1) }));
      expect((await a((s) => listPlans(s, { now: NOW })))[0]).toMatchObject({ day: day(1), overdue: false });
      await a((s) => cancelPlan(s, ctx(), p.id));
      expect(await a((s) => listPlans(s, { open: true, now: NOW }))).toEqual([]);
      await expect(a((s) => updatePlan(s, ctx(), p.id, { servings: 2 }))).rejects.toThrow(/closed/);
      expect(await lines()).toEqual([]);
    });

    it("orders for a plan what is short, and nothing for what the stock covers", async () => {
      // 8 servings: 800 g flour, 200 g butter. Flour 3000 - 800 = 2200 stays over the minimum; butter 150 - 200 is 50 short: one 250 g pack.
      const p1 = await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(2), servings: 8 }));
      ids.p1 = p1.id;
      expect(await line("Flour")).toBeUndefined();
      expect(await line("Butter")).toMatchObject({
        kind: "production",
        need: 50,
        lowQty: 0,
        productionQty: 50,
        packs: 1,
        packLabel: "250 g",
        plans: [{ id: p1.id, recipeName: "Pasta", day: day(2), servings: 8, qty: 200, overdue: false }],
      });
      expect(await line("Salt")).toBeUndefined();
    });

    it("adds the plans up, rounds the whole need to packs, and counts an overdue plan", async () => {
      // 12 more servings: 1200 g flour, 300 g butter. Flour demand 2000: 3000 - 2000 = 1000 is under 2000, so up to 5000 is 4000 g, four bags.
      // Butter demand 500 g: 500 - 150 = 350, two packs of 250 g.
      const p2 = await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(3), servings: 12 }));
      expect(await line("Flour")).toMatchObject({ kind: "production", need: 4000, packs: 4, productionQty: 4000, lowQty: 0 });
      expect(await line("Butter")).toMatchObject({ need: 350, packs: 2, over: 150 });
      // Yesterday's plan, never made: still counted, and marked. 4 servings: 400 g flour and 100 g butter.
      const late = await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(-1), servings: 4 }));
      const flour = (await line("Flour"))!;
      expect(flour.need).toBe(4400);
      expect(flour.plans.map((p) => [p.id, p.qty, p.overdue])).toEqual([
        [late.id, 400, true],
        [ids.p1!, 800, false],
        [p2.id, 1200, false],
      ]);
      await a((s) => cancelPlan(s, ctx(), late.id));
    });

    it("leaves out a plan beyond the look-ahead, and follows the look-ahead it is given", async () => {
      const far = await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(10), servings: 40 }));
      expect((await line("Flour"))!.need).toBe(4000);
      // 40 servings more is 4000 g more flour: 6000 g planned against 3000 g, so up to 5000 g is 8000 g.
      expect((await lines({ lookAheadDays: 14 })).find((l) => l.name === "Flour")!.need).toBe(8000);
      expect((await lines({ lookAheadDays: 14 })).find((l) => l.name === "Flour")!.plans.some((p) => p.id === far.id)).toBe(true);
      await a((s) => cancelPlan(s, ctx(), far.id));
    });

    it("says both when the stock is low on its own and a plan needs more", async () => {
      // Count the flour down to 1500 g: below the minimum by itself (lacks 3500 to reach 5000), and the plans take 2000 g more.
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cooler!, qty: 1500, userId: "u1" }));
      expect(await line("Flour")).toMatchObject({ kind: "both", lowQty: 3500, productionQty: 2000, need: 5500, packs: 6 });
      // Without plans it is the old low-stock line.
      for (const p of await a((s) => listPlans(s, { open: true, now: NOW }))) await a((s) => cancelPlan(s, ctx(), p.id));
      expect(await line("Flour")).toMatchObject({ kind: "low_stock", lowQty: 3500, productionQty: 0, need: 3500, plans: [] });
    });

    it("counts what is already on order, so a plan is not ordered twice", async () => {
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cooler!, qty: 3000, userId: "u1" }));
      await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(1), servings: 20 }));
      // 20 servings: 2000 g flour, 500 g butter. Butter: 150 on hand, 500 needed: two packs of 250 g.
      expect((await line("Butter"))!.packs).toBe(2);
      const id = await a((s) => createOrder(s, { lines: [{ ingredientId: ids.butter!, packs: 2 }], userId: "u1" }));
      await a((s) => markOrdered(s, id, { userId: "u1" }));
      expect(await line("Butter")).toBeUndefined();
      expect(await line("Flour")).toMatchObject({ need: 4000, packs: 4 });
    });

    it("picks among several pack sizes for the whole need", async () => {
      await a((s) => addPack(s, ctx(), { ingredientId: ids.flour, qty: 5, unit: "kg", priceCents: 400 }));
      // Flour 3000 g, 2000 g planned: 1000 short of the minimum, up to 5000 is 4000 g: one 5 kg bag is 1000 over, four 1 kg bags are exact.
      expect(await line("Flour")).toMatchObject({ need: 4000, over: 0, picks: [{ packs: 4, packLabel: "1 kg" }] });
    });

    it("finishes a plan in two explicit ways: booked as made once, or only closed", async () => {
      const levelOf = async (item: string) => (await a((s) => getStock(s))).items.find((i) => i.id === ids[item])!.total;
      // Start from a known count, then plan 4 servings: 400 g flour and 100 g butter.
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cooler!, qty: 3000, userId: "u1" }));
      await a((s) => recordCount(s, { itemId: ids.butterItem!, locationId: ids.cooler!, qty: 500, userId: "u1" }));
      const open = await a((s) => listPlans(s, { open: true, now: NOW }));
      for (const p of open) await a((s) => cancelPlan(s, ctx(), p.id));
      const p1 = await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(1), servings: 4 }));
      // Record as prepped: the ingredients come off stock and the plan stops being demand.
      const out = await a((s) => finishPlan(s, ctx(), p1.id, { record: true, userId: "u1" }));
      expect(out!.moves.map((m) => [m.name, m.qty])).toEqual(
        expect.arrayContaining([
          ["Flour", 400],
          ["Butter", 100],
        ]),
      );
      expect([await levelOf("flourItem"), await levelOf("butterItem")]).toEqual([2600, 400]);
      expect(await a((s) => listPlans(s, { open: true, now: NOW }))).toEqual([]);
      // The same plan sends the same event id, so booking it again changes nothing.
      const again = await a((s) =>
        recordUsage(s, { kind: "made", recipeId: ids.pasta, qty: 4, siteId: "site-a", eventId: planEventId(p1.id), userId: "u1" }),
      );
      expect(again.duplicate).toBe(true);
      expect(await levelOf("flourItem")).toBe(2600);
      await expect(a((s) => finishPlan(s, ctx(), p1.id, { record: true, userId: "u1" }))).rejects.toThrow(/already closed/);
      // Already recorded by hand: only closed, nothing taken off.
      const p2 = await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(1), servings: 8 }));
      expect(await a((s) => finishPlan(s, ctx(), p2.id, { record: false, userId: "u1" }))).toBeNull();
      expect(await levelOf("flourItem")).toBe(2600);
      expect(await a((s) => listPlans(s, { open: true, now: NOW }))).toEqual([]);
      // Leave an open plan for the next test.
      await a((s) => createPlan(s, ctx(), { recipeId: ids.pasta, day: day(2), servings: 2 }));
    });

    it("does not delete a recipe while a plan to make it is open", async () => {
      await expect(a((s) => deleteRecipe(s, ctx(), ids.pasta!))).rejects.toThrow(/plan/);
    });

    it("says by when to order, from the supplier's lead time, and takes the look-ahead from the business option", async () => {
      await a(async (s) => {
        ids.dairy = await createVendor(s, ctx(), { name: "Dairy", leadTimeDays: 2 });
        ids.cream = await createIngredient(s, ctx(), {
          name: "Cream",
          vendorId: ids.dairy,
          pack: { priceCents: 200, qty: 500, unit: "g" },
        });
        ids.creamItem = await trackItem(s, ctx(), { ingredientId: ids.cream!, unit: "g", locationIds: [ids.cooler!] });
        // Soup: 2 servings take 300 g cream.
        ids.soup = await saveRecipe(s, ctx(), { name: "Soup", servings: 2, lines: [{ ingredientId: ids.cream!, qty: 300, unit: "g" }] });
        await createPlan(s, ctx(), { recipeId: ids.soup, day: day(3), servings: 2 });
      });
      const groupOf = async () => (await a((s) => orderSuggestions(s, { now: NOW }))).find((g) => g.vendorName === "Dairy")!;
      let g = await groupOf();
      expect(g.leadTimeDays).toBe(2);
      // Needed on the 17th, delivery takes 2 days: order by the 15th, which is still ahead of the 14th.
      expect(g.lines.map((l) => [l.name, l.kind, l.neededBy, l.orderBy, l.late])).toEqual([["Cream", "production", day(3), day(1), false]]);
      // A slower supplier makes the same line late.
      await a((s) => updateVendor(s, ctx(), ids.dairy!, { leadTimeDays: 5 }));
      g = await groupOf();
      expect([g.lines[0]!.orderBy, g.lines[0]!.late]).toEqual([day(-2), true]);
      // No lead time said: the day it is needed is there, an order-by day is not guessed.
      await a((s) => updateVendor(s, ctx(), ids.dairy!, { leadTimeDays: null }));
      g = await groupOf();
      expect([g.leadTimeDays, g.lines[0]!.neededBy, g.lines[0]!.orderBy, g.lines[0]!.late]).toEqual([null, day(3), null, false]);
      await expect(a((s) => updateVendor(s, ctx(), ids.dairy!, { leadTimeDays: 61 }))).rejects.toThrow(/days to deliver/i);
      await expect(a((s) => updateVendor(s, ctx(), ids.dairy!, { leadTimeDays: 1.5 }))).rejects.toThrow(/days to deliver/i);
      // The look-ahead is the business's choice: with 2 days the plan on the 17th is not yet counted.
      await a((s) => setOptions(s, ctx(), { lookAheadDays: 2 }, { historyKeepMonths: 0 }));
      expect((await lines()).find((l) => l.name === "Cream")).toBeUndefined();
      await expect(a((s) => setOptions(s, ctx(), { lookAheadDays: 0 }, { historyKeepMonths: 0 }))).rejects.toThrow(/1 to 30/);
      await a((s) => setOptions(s, ctx(), { lookAheadDays: 7 }, { historyKeepMonths: 0 }));
      expect((await lines()).find((l) => l.name === "Cream")?.kind).toBe("production");
    });
  });
}

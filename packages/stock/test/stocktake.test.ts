import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, saveRecipe, updateIngredient } from "@foodcost/kitchen";
import {
  cancelStocktake,
  createLocation,
  finishStocktake,
  getStock,
  getStocktake,
  listStocktakes,
  openStocktake,
  recordCount,
  recordUsage,
  startStocktake,
  trackItem,
  updateItem,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `take-${++n}`, now: Date.now() });

for (const target of TARGETS) {
  describe(`stocktakes on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const level = async (item: string, loc: string) =>
      (await a((s) => getStock(s))).items.find((i) => i.id === ids[item])!.levels[ids[loc]!];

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
        // Oat milk: a case of 6 l costs €12.00, so 2 €/l. Rice: 5 kg for €10.00, 2 €/kg. Cups: no price.
        ids.milk = await createIngredient(s, ctx(), { name: "Oat milk", pack: { priceCents: 1200, qty: 6, unit: "l" } });
        ids.rice = await createIngredient(s, ctx(), { name: "Rice", pack: { priceCents: 1000, qty: 5, unit: "kg" } });
        ids.cups = await createIngredient(s, ctx(), { name: "Takeaway cups", kind: "supply" });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.dry = await createLocation(s, ctx(), { name: "Dry store" });
        ids.milkItem = await trackItem(s, ctx(), {
          ingredientId: ids.milk!,
          unit: "l",
          packName: "case",
          packSize: 6,
          locationIds: [ids.cooler!, ids.dry!],
        });
        ids.riceItem = await trackItem(s, ctx(), { ingredientId: ids.rice!, unit: "kg", locationIds: [ids.dry!] });
        ids.cupItem = await trackItem(s, ctx(), {
          ingredientId: ids.cups!,
          unit: "each",
          packName: "sleeve",
          packSize: 50,
          locationIds: [ids.dry!],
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

    it("counts in packs plus loose units", async () => {
      const r = await a((s) => recordCount(s, { itemId: ids.milkItem!, locationId: ids.cooler!, packs: 3, qty: 2, userId: "u1" }));
      expect([r.counted, r.qty]).toEqual([20, 20]);
      await expect(
        a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, packs: 1, qty: 0, userId: "u1" })),
      ).rejects.toThrow(/no pack size/);
      await expect(
        a((s) => recordCount(s, { itemId: ids.milkItem!, locationId: ids.cooler!, packs: 1.5, qty: 0, userId: "u1" })),
      ).rejects.toThrow(/whole number/);
      await expect(a((s) => updateItem(s, ctx(), ids.riceItem!, { packName: "sack", packSize: null }))).rejects.toThrow(
        /how much one pack holds/,
      );
      const view = await a((s) => getStock(s));
      expect(view.items.find((i) => i.id === ids.milkItem)).toMatchObject({ packName: "case", packSize: 6, supply: false });
      expect(view.items.find((i) => i.id === ids.cupItem)).toMatchObject({ packName: "sleeve", packSize: 50, supply: true });
    });

    it("applies a late count at the moment it was made, and lets a later count win", async () => {
      const now = Date.now();
      await a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 10, userId: "u1", at: now - 120_000 }));
      // 1 kg thrown away 30 s ago: 9 kg left.
      await a((s) =>
        recordUsage(s, { kind: "wasted", ingredientId: ids.rice!, qty: 1, unit: "kg", userId: "u1", reason: "Other", at: now - 30_000 }),
      );
      expect(await level("riceItem", "dry")).toBe(9);
      // Counted 12 kg a minute ago, without signal; sent now. The 1 kg thrown away since still comes off.
      const late = await a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 12, userId: "u2", at: now - 60_000 }));
      expect([late.counted, late.qty, late.superseded]).toEqual([12, 11, undefined]);
      // An even older count arrives: kept as history, the level stays.
      const old = await a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 5, userId: "u3", at: now - 90_000 }));
      expect([old.qty, old.superseded]).toEqual([11, true]);
      expect(await level("riceItem", "dry")).toBe(11);
    });

    it("records a count sent twice only once", async () => {
      const eventId = crypto.randomUUID();
      const first = await a((s) =>
        recordCount(s, { itemId: ids.cupItem!, locationId: ids.dry!, packs: 4, qty: 10, userId: "u1", eventId }),
      );
      await a((s) => recordUsage(s, { kind: "wasted", ingredientId: ids.cups!, qty: 10, unit: "each", userId: "u1", reason: "Other" }));
      const again = await a((s) =>
        recordCount(s, { itemId: ids.cupItem!, locationId: ids.dry!, packs: 4, qty: 10, userId: "u1", eventId }),
      );
      expect([first.qty, again.qty, again.duplicate]).toEqual([210, 210, true]);
      expect(await level("cupItem", "dry")).toBe(200);
      const events = await a((s) => s.selectFrom("events").select("id").where("id", "=", eventId).execute());
      expect(events).toHaveLength(1);
      await expect(
        a((s) => recordCount(s, { itemId: ids.cupItem!, locationId: ids.dry!, qty: 1, userId: "u1", eventId: "not-an-id" })),
      ).rejects.toThrow(/not valid/);
    });

    it("runs a stocktake: one at a time, differences per item, value for those who may see it", async () => {
      const started = await a((s) => startStocktake(s, { userId: "u1", note: "Month end" }));
      expect(started.alreadyOpen).toBe(false);
      const again = await a((s) => startStocktake(s, { userId: "u2" }));
      expect([again.alreadyOpen, again.stocktake.id]).toEqual([true, started.stocktake.id]);
      const id = started.stocktake.id;
      expect((await a((s) => openStocktake(s)))?.id).toBe(id);

      // Milk: 20 l expected in the cooler, found 2 cases + 1 l = 13 l (7 l short, €14.00). Counted twice: the last count holds.
      await a((s) => recordCount(s, { itemId: ids.milkItem!, locationId: ids.cooler!, packs: 1, qty: 0, userId: "u1", stocktakeId: id }));
      await a((s) => recordCount(s, { itemId: ids.milkItem!, locationId: ids.cooler!, packs: 2, qty: 1, userId: "u1", stocktakeId: id }));
      // Rice: 11 kg expected, found 11.5 kg (0.5 kg over, €1.00).
      await a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 11.5, userId: "u2", stocktakeId: id }));
      // A count outside the stocktake doesn't belong to it.
      await a((s) => recordCount(s, { itemId: ids.cupItem!, locationId: ids.dry!, qty: 150, userId: "u2" }));

      const view = await a((s) => getStocktake(s, id, { withValue: true }));
      expect([view.status, view.note, view.places, view.counted]).toEqual(["open", "Month end", 4, 2]);
      expect(view.notCounted.map((x) => `${x.name} in ${x.location}`)).toEqual(["Oat milk in Dry store", "Takeaway cups in Dry store"]);
      expect(view.items).toEqual([
        {
          itemId: ids.milkItem,
          name: "Oat milk",
          unit: "l",
          expected: 20,
          found: 13,
          difference: -7,
          foundCents: 2600,
          differenceCents: -1400,
          unitCents: 200,
        },
        {
          itemId: ids.riceItem,
          name: "Rice",
          unit: "kg",
          expected: 11,
          found: 11.5,
          difference: 0.5,
          foundCents: 2300,
          differenceCents: 100,
          unitCents: 200,
        },
      ]);
      // The whole site at today's prices: 13 l milk (€26) + 11.5 kg rice (€23); cups have no price.
      expect([view.valueCents, view.differenceCents, view.unpriced]).toEqual([4900, -1300, 1]);
      expect(view.counts.find((c) => c.itemId === ids.milkItem)).toMatchObject({ qty: 13, packs: 2 });
      const plain = await a((s) => getStocktake(s, id));
      expect(plain.valueCents).toBeUndefined();
      expect(plain.items[0]!.foundCents).toBeUndefined();

      await a((s) => finishStocktake(s, { id, userId: "u1" }));
      await expect(a((s) => finishStocktake(s, { id, userId: "u1" }))).rejects.toThrow(/already finished/);
      expect(await a((s) => openStocktake(s))).toBeNull();

      const next = await a((s) => startStocktake(s, { userId: "u1" }));
      expect(next.stocktake.id).not.toBe(id);
      await a((s) => cancelStocktake(s, { id: next.stocktake.id, userId: "u1" }));
      const list = await a((s) => listStocktakes(s));
      expect(list.map((t) => t.status)).toEqual(["cancelled", "finished"]);
    });

    it("keeps a finished stocktake's results: only counts made before it ended still join it", async () => {
      const { stocktake } = await a((s) => startStocktake(s, { userId: "u1" }));
      const madeDuring = Date.now() - 1_000;
      await a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 4, userId: "u1", stocktakeId: stocktake.id }));
      await a((s) => finishStocktake(s, { id: stocktake.id, userId: "u1" }));
      const before = await a((s) => getStocktake(s, stocktake.id));
      // A phone sends a count made after the end: it is kept, but as an ordinary count.
      const late = await a((s) =>
        recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 9, userId: "u2", stocktakeId: stocktake.id }),
      );
      expect(late).toMatchObject({ outsideStocktake: true, qty: 9 });
      expect((await a((s) => getStocktake(s, stocktake.id))).items).toEqual(before.items);
      expect(await level("riceItem", "dry")).toBe(9);
      // A count made while it was open, sent after the end (no signal in the cellar), still belongs to it.
      const offline = await a((s) =>
        recordCount(s, {
          itemId: ids.milkItem!,
          locationId: ids.dry!,
          qty: 3,
          userId: "u2",
          stocktakeId: stocktake.id,
          at: madeDuring + 500,
        }),
      );
      expect(offline.outsideStocktake).toBeUndefined();
      expect((await a((s) => getStocktake(s, stocktake.id))).counts.map((c) => c.itemId)).toContain(ids.milkItem);
    });

    it("refuses a count id that was used for another kind of event", async () => {
      const eventId = crypto.randomUUID();
      await a((s) => recordUsage(s, { kind: "received", ingredientId: ids.rice!, qty: 1, unit: "kg", userId: "u1", eventId }));
      await expect(
        a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 1, userId: "u1", eventId })),
      ).rejects.toThrow(/already used/);
    });

    it("keeps stocktakes inside their company", async () => {
      const [take] = await a((s) => listStocktakes(s));
      await expect(withCompany(db, "b", (s) => getStocktake(s, take!.id))).rejects.toThrow(/doesn't exist/);
      await expect(withCompany(db, "b", (s) => finishStocktake(s, { id: take!.id, userId: "x" }))).rejects.toThrow(/doesn't exist/);
      await expect(
        a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.dry!, qty: 1, userId: "u1", stocktakeId: crypto.randomUUID() })),
      ).rejects.toThrow(/stocktake/);
      expect(await withCompany(db, "b", (s) => listStocktakes(s))).toEqual([]);
    });

    it("keeps supplies out of recipes", async () => {
      await expect(
        a((s) => saveRecipe(s, ctx(), { name: "Coffee to go", servings: 1, lines: [{ ingredientId: ids.cups!, qty: 1, unit: "each" }] })),
      ).rejects.toThrow(/supply/);
      await a((s) => saveRecipe(s, ctx(), { name: "Rice bowl", servings: 1, lines: [{ ingredientId: ids.rice!, qty: 100, unit: "g" }] }));
      await expect(a((s) => updateIngredient(s, ctx(), ids.rice!, { kind: "supply" }))).rejects.toThrow(/recipe still uses/);
      await expect(a((s) => updateIngredient(s, ctx(), ids.milk!, { kind: "drink" as never }))).rejects.toThrow(/food or supply/);
    });
  });
}

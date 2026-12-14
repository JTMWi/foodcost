import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient } from "@foodcost/kitchen";
import {
  createLocation,
  getStock,
  itemHistory,
  moveStock,
  recordCount,
  recordUsage,
  setWasteReasons,
  trackItem,
  wasteReasons,
  DEFAULT_WASTE_REASONS,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `moves-${++n}`, now: Date.now() });

for (const target of TARGETS) {
  describe(`stock movements on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const levels = async (item: string) => (await a((s) => getStock(s))).items.find((i) => i.id === ids[item])!.levels;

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
        ids.milk = await createIngredient(s, ctx(), { name: "Oat milk" });
        ids.cellar = await createLocation(s, ctx(), { name: "Cellar" });
        ids.bar = await createLocation(s, ctx(), { name: "Bar" });
        ids.milkItem = await trackItem(s, ctx(), { ingredientId: ids.milk!, unit: "l", locationIds: [ids.cellar!] });
        await recordCount(s, { itemId: ids.milkItem!, locationId: ids.cellar!, qty: 12, userId: "u1", at: Date.now() - 600_000 });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("moves stock between locations, in any unit of the same kind, never more than is there", async () => {
      const r = await a((s) =>
        moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.cellar!, toLocationId: ids.bar!, qty: 4, userId: "u1" }),
      );
      expect([r.qty, r.unit, r.duplicate]).toEqual([4, "l", false]);
      // The bar wasn't a place for oat milk yet: now it is.
      expect(await levels("milkItem")).toEqual({ [ids.cellar!]: 8, [ids.bar!]: 4 });
      await a((s) =>
        moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.cellar!, toLocationId: ids.bar!, qty: 500, unit: "ml", userId: "u1" }),
      );
      expect(await levels("milkItem")).toEqual({ [ids.cellar!]: 7.5, [ids.bar!]: 4.5 });
      await expect(
        a((s) => moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.cellar!, toLocationId: ids.bar!, qty: 8, userId: "u1" })),
      ).rejects.toThrow(/Only 7.5 l/);
      await expect(
        a((s) => moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.bar!, toLocationId: ids.bar!, qty: 1, userId: "u1" })),
      ).rejects.toThrow(/two different/);
      await expect(
        a((s) =>
          moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.bar!, toLocationId: ids.cellar!, qty: 1, unit: "kg", userId: "u1" }),
        ),
      ).rejects.toThrow(/counted in l/);
      const eventId = crypto.randomUUID();
      await a((s) =>
        moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.bar!, toLocationId: ids.cellar!, qty: 1, userId: "u1", eventId }),
      );
      const again = await a((s) =>
        moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.bar!, toLocationId: ids.cellar!, qty: 1, userId: "u1", eventId }),
      );
      expect(again.duplicate).toBe(true);
      expect(await levels("milkItem")).toEqual({ [ids.cellar!]: 8.5, [ids.bar!]: 3.5 });
      await expect(
        withCompany(db, "b", (s) =>
          moveStock(s, { itemId: ids.milkItem!, fromLocationId: ids.cellar!, toLocationId: ids.bar!, qty: 1, userId: "x" }),
        ),
      ).rejects.toThrow(/no longer/);
    });

    it("keeps a late count right when stock was moved after it", async () => {
      // Counted 9 l in the cellar 5 minutes ago (sent late); since then 4 l + 0.5 l went to the bar and 1 l came back.
      const r = await a((s) =>
        recordCount(s, { itemId: ids.milkItem!, locationId: ids.cellar!, qty: 9, userId: "u2", at: Date.now() - 300_000 }),
      );
      expect(r.qty).toBe(5.5);
    });

    it("throws away from the place it was in, with one of the company's reasons", async () => {
      expect(await a(wasteReasons)).toEqual(DEFAULT_WASTE_REASONS);
      const r = await a((s) =>
        recordUsage(s, {
          kind: "wasted",
          ingredientId: ids.milk!,
          qty: 1,
          unit: "l",
          locationId: ids.bar!,
          reason: "Spoiled",
          userId: "u1",
        }),
      );
      // 3.5 l in the bar, 5.5 l in the cellar: the bar goes first because it was thrown away there.
      expect(r.moves).toEqual([expect.objectContaining({ locationId: ids.bar, qty: 1 })]);
      await expect(
        a((s) => recordUsage(s, { kind: "wasted", ingredientId: ids.milk!, qty: 1, unit: "l", reason: "Cat ate it", userId: "u1" })),
      ).rejects.toThrow(/from the list/);
      await expect(
        a((s) => recordUsage(s, { kind: "received", ingredientId: ids.milk!, qty: 1, unit: "l", reason: "Spoiled", userId: "u1" })),
      ).rejects.toThrow(/only for stock thrown away/);
      expect(await a((s) => setWasteReasons(s, [" Cat ate it ", "cat ate it", "", "Other"]))).toEqual(["Cat ate it", "Other"]);
      await a((s) => recordUsage(s, { kind: "wasted", ingredientId: ids.milk!, qty: 0.5, unit: "l", reason: "Cat ate it", userId: "u1" }));
      await expect(a((s) => setWasteReasons(s, []))).rejects.toThrow(/1 to 20/);
      expect(await withCompany(db, "b", wasteReasons)).toEqual(DEFAULT_WASTE_REASONS);
    });

    it("tells an item's story, newest first, in amounts", async () => {
      const h = await a((s) => itemHistory(s, ids.milkItem!));
      expect(h.map((e) => e.kind)).toEqual(["wasted", "wasted", "moved", "moved", "moved", "counted", "counted"]);
      expect(h[0]).toMatchObject({ kind: "wasted", reason: "Cat ate it", changes: [{ locationId: ids.cellar, qty: -0.5 }] });
      expect(h[1]).toMatchObject({ reason: "Spoiled", changes: [{ locationId: ids.bar, qty: -1 }] });
      expect(h.find((e) => e.kind === "moved")!.changes).toEqual([
        { locationId: ids.bar, qty: -1 },
        { locationId: ids.cellar, qty: 1 },
      ]);
      // The late count happened 5 minutes ago, so it sits among the older entries.
      expect(h.filter((e) => e.kind === "counted").map((e) => e.counted)).toEqual([9, 12]);
      expect(await a((s) => itemHistory(s, ids.milkItem!, { limit: 2 }))).toHaveLength(2);
      await expect(withCompany(db, "b", (s) => itemHistory(s, ids.milkItem!))).rejects.toThrow(/no longer/);
    });

    it("takes the old word for the first default reason and records it as Expired", async () => {
      // The first default reason was "Past its date": a stale screen or a queued count may still send it.
      await a((s) => setWasteReasons(s, DEFAULT_WASTE_REASONS));
      await a((s) =>
        recordUsage(s, { kind: "wasted", ingredientId: ids.milk!, qty: 0.5, unit: "l", reason: "Past its date", userId: "u1" }),
      );
      expect((await a((s) => itemHistory(s, ids.milkItem!, { limit: 1 })))[0]).toMatchObject({ kind: "wasted", reason: "Expired" });
      // A business that kept "Past its date" in its own list keeps it as it is.
      await a((s) => setWasteReasons(s, ["Past its date", "Expired"]));
      await a((s) =>
        recordUsage(s, { kind: "wasted", ingredientId: ids.milk!, qty: 0.5, unit: "l", reason: "Past its date", userId: "u1" }),
      );
      expect((await a((s) => itemHistory(s, ids.milkItem!, { limit: 1 })))[0]).toMatchObject({ reason: "Past its date" });
    });
  });
}

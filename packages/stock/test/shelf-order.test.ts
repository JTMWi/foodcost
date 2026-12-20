import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient } from "@foodcost/kitchen";
import { createLocation, getStock, setShelfOrder, trackItem } from "../src/index.ts";
import { levelsAgree } from "./agree.ts";

/* The order a place is walked in: set by naming the items, only changed rows written, never part of the change history. */
let n = 0;

for (const target of TARGETS) {
  describe(`shelf order on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `shelf-${++n}`, now: Date.UTC(2026, 11, 14, 10) });
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);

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
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.dry = await createLocation(s, ctx(), { name: "Dry store" });
        for (const name of ["Butter", "Cream", "Milk"]) {
          const ing = await createIngredient(s, ctx(), { name, pack: { priceCents: 100, qty: 1, unit: "kg" } });
          ids[name] = await trackItem(s, ctx(), { ingredientId: ing, unit: "kg", locationIds: [ids.cooler!] });
        }
      });
    });
    afterAll(async () => {
      await levelsAgree(db, admin);
      await close();
    });

    const shelf = async () => (await a((s) => getStock(s, {}))).items.map((i) => [i.name, i.shelf[ids.cooler!] ?? null]);

    it("has no order until one is set", async () => {
      expect(await shelf()).toEqual([
        ["Butter", null],
        ["Cream", null],
        ["Milk", null],
      ]);
    });

    it("keeps the order that was named, and leaves out what was not named", async () => {
      await a((s) => setShelfOrder(s, ids.cooler!, [ids.Milk!, ids.Butter!]));
      expect(await shelf()).toEqual([
        ["Butter", 1],
        ["Cream", null],
        ["Milk", 0],
      ]);
      await a((s) => setShelfOrder(s, ids.cooler!, [ids.Cream!, ids.Milk!, ids.Butter!]));
      expect(await shelf()).toEqual([
        ["Butter", 2],
        ["Cream", 0],
        ["Milk", 1],
      ]);
    });

    it("refuses an item that is not kept in the place, a repeat, and a gone place", async () => {
      await expect(a((s) => setShelfOrder(s, ids.dry!, [ids.Milk!]))).rejects.toThrow(/isn't kept in this place/);
      await expect(a((s) => setShelfOrder(s, ids.cooler!, [ids.Milk!, ids.Milk!]))).rejects.toThrow(/once/);
      await expect(a((s) => setShelfOrder(s, "nope", []))).rejects.toThrow(/no longer exists/);
    });
  });
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  comparisonTable,
  createGroup,
  createIngredient,
  createVendor,
  groupComparison,
  groupTogether,
  listGroups,
  setGroupDefault,
  supplierPriceChanges,
  supplierPriceReport,
  supplierPricesTable,
  toCsv,
  updateIngredient,
  yearStart,
} from "../src/index.ts";

const DAY = 86_400_000;
const NOW = 1_765_000_000_000;
let n = 0;
const at = (daysAgo: number): ChangeContext => ({ userId: "u1", source: "app", batchId: `sp-${++n}`, now: NOW - daysAgo * DAY });
const pack = (priceCents: number, qty = 1, unit = "kg") => ({ pack: { priceCents, qty, unit } });

for (const target of TARGETS) {
  describe(`price changes per supplier on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};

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
        const metro = (ids.metro = await createVendor(s, at(100), { name: "Metro" }));
        const bio = (ids.bio = await createVendor(s, at(100), { name: "Bio" }));
        // Butter: 8.00, then 9.00 sixty days ago, then 10.00 ten days ago.
        ids.butter = await createIngredient(s, at(100), { name: "Butter", vendorId: metro, ...pack(800) });
        await updateIngredient(s, at(60), ids.butter, pack(900));
        await updateIngredient(s, at(10), ids.butter, pack(1000));
        // Flour: a bigger pack at the same price per kg is no change.
        ids.flour = await createIngredient(s, at(100), { name: "Flour", vendorId: metro, ...pack(100) });
        await updateIngredient(s, at(5), ids.flour, pack(2500, 25));
        // Salt: typed wrong and put back the next day.
        ids.salt = await createIngredient(s, at(100), { name: "Salt", vendorId: metro, ...pack(50) });
        await updateIngredient(s, at(20), ids.salt, pack(55));
        await updateIngredient(s, at(19), ids.salt, pack(50));
        // Oil: 4.00 to 6.00 a litre at Bio.
        ids.oil = await createIngredient(s, at(100), { name: "Oil", vendorId: bio, ...pack(400, 1, "l") });
        await updateIngredient(s, at(15), ids.oil, pack(600, 1, "l"));
        // Milk: moved from Bio (1.00) to Metro (1.20), which is nobody's price rise; Metro then went to 1.26.
        ids.milk = await createIngredient(s, at(100), { name: "Milk", vendorId: bio, ...pack(100, 1, "l") });
        await updateIngredient(s, at(12), ids.milk, { vendorId: metro, ...pack(120, 1, "l") });
        await updateIngredient(s, at(4), ids.milk, pack(126, 1, "l"));
        // Eggs, no supplier: 0.30 a piece, then 12 for 3.00 (0.25 a piece).
        ids.eggs = await createIngredient(s, at(100), { name: "Eggs", ...pack(30, 1, "each") });
        await updateIngredient(s, at(8), ids.eggs, pack(300, 12, "each"));
        // Rice had no price until a week ago: nothing to compare with.
        ids.rice = await createIngredient(s, at(100), { name: "Rice", vendorId: metro });
        await updateIngredient(s, at(7), ids.rice, pack(200));
        // Cumin is new in the period.
        ids.cumin = await createIngredient(s, at(5), { name: "Cumin", vendorId: bio, ...pack(900) });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("averages each supplier's products over the last 30 days", async () => {
      const r = await withCompany(db, "a", (s) => supplierPriceChanges(s, { from: NOW - 30 * DAY, to: NOW }));
      expect(r.suppliers.map((v) => [v.name, v.averagePercent, v.products, v.up, v.down, v.same, v.changes])).toEqual([
        ["Bio", 25, 2, 1, 0, 1, 1], // (50 + 0) / 2
        ["Metro", 3.2222, 5, 2, 0, 3, 4], // (11.1111 + 5 + 0 + 0 + 0) / 5
        ["", -16.6667, 1, 0, 1, 0, 1],
      ]);
      const metro = r.suppliers[1]!;
      expect(metro.items.map((i) => [i.name, i.percent, i.from.cents, i.to.cents, i.changes])).toEqual([
        ["Butter", 11.1111, 900, 1000, 1],
        ["Milk", 5, 120, 126, 1],
        ["Flour", 0, 100, 100, 0],
        ["Rice", 0, 200, 200, 0],
        ["Salt", 0, 50, 50, 2],
      ]);
      expect(r.suppliers[2]!.vendorId).toBeNull();
      expect(r.suppliers[2]!.items[0]).toMatchObject({ name: "Eggs", from: { cents: 30, per: "each" }, to: { cents: 25, per: "each" } });
    });

    it("reads an earlier period from the same history", async () => {
      const r = await withCompany(db, "a", (s) => supplierPriceChanges(s, { from: NOW - 90 * DAY, to: NOW - 31 * DAY }));
      const metro = r.suppliers.find((v) => v.name === "Metro")!;
      // Only butter moved then: 8.00 to 9.00. Flour and salt stood still; rice had no price and milk was not Metro's yet.
      expect(metro.items.map((i) => [i.name, i.percent])).toEqual([
        ["Butter", 12.5],
        ["Flour", 0],
        ["Salt", 0],
      ]);
      expect(metro.averagePercent).toBe(4.1667);
      const bio = r.suppliers.find((v) => v.name === "Bio")!;
      expect(bio.items.map((i) => i.name)).toEqual(["Milk", "Oil"]);
      await expect(withCompany(db, "a", (s) => supplierPriceChanges(s, { from: NOW, to: NOW }))).rejects.toMatchObject({ field: "from" });
    });

    it("offers 30, 90 and 365 days and this year beside last year", async () => {
      // Brussels is an hour ahead of UTC in winter: the year starts at 23:00 UTC on 31 December.
      expect(yearStart(2026, "Europe/Brussels")).toBe(Date.UTC(2025, 11, 31, 23));
      expect(yearStart(2026, "America/New_York")).toBe(Date.UTC(2026, 0, 1, 5));
      expect(yearStart(2026, "UTC")).toBe(Date.UTC(2026, 0, 1));
      const d90 = await withCompany(db, "a", (s) => supplierPriceReport(s, "90", NOW));
      // Butter over 90 days: 8.00 to 9.00 to 10.00 is 25 %.
      expect(d90.suppliers.find((v) => v.name === "Metro")!.items[0]).toMatchObject({ name: "Butter", percent: 25, changes: 2 });
      expect(d90.previous).toBeNull();
      // NOW is 6 December 2025: everything in the test happened this year, nothing last year.
      const year = await withCompany(db, "a", (s) => supplierPriceReport(s, "year", NOW));
      expect(year.from).toBe(Date.UTC(2024, 11, 31, 23));
      expect(year.suppliers.find((v) => v.name === "Metro")!.items[0]).toMatchObject({ name: "Butter", percent: 25 });
      expect(year.previous).toMatchObject({ from: Date.UTC(2023, 11, 31, 23), to: Date.UTC(2024, 11, 31, 23), suppliers: [] });
      await expect(withCompany(db, "a", (s) => supplierPriceReport(s, "7", NOW))).rejects.toMatchObject({ field: "period" });
    });

    it("gives one CSV row per supplier and product", async () => {
      const r = await withCompany(db, "a", (s) => supplierPriceChanges(s, { from: NOW - 30 * DAY, to: NOW }));
      const lines = toCsv(supplierPricesTable(r), true).trim().split("\r\n");
      expect(lines[0]).toContain("Supplier;Product;Price before;Price at the end;Per;Change %;Price changes;Supplier average %");
      expect(lines).toContain("Metro;Butter;9;10;kg;11,11;1;3,22");
      expect(lines).toContain("No supplier;Eggs;0,3;0,25;piece;-16,67;1;-16,67");
    });

    it("compares suppliers on the interchangeable ingredients of a group, per kg", async () => {
      await withCompany(db, "a", async (s) => {
        const tomato = await createGroup(s, at(2), { name: "Tomato" });
        const onion = await createGroup(s, at(2), { name: "Onion" });
        const add = (name: string, vendorId: string | null, groupId: string, p: ReturnType<typeof pack>) =>
          createIngredient(s, at(2), { name, vendorId, groupId, ...p });
        ids.tomatoMetro = await add("Tomato Metro", ids.metro!, tomato, pack(300)); // 3.00 a kg
        await add("Tomato Bio crate", ids.bio!, tomato, pack(1500, 6)); // 2.50 a kg
        await add("Tomato Bio loose", ids.bio!, tomato, pack(280)); // dearer than Bio's crate: not Bio's offer
        await add("Tomato by the piece", ids.metro!, tomato, pack(50, 1, "each")); // per piece: can't be compared with per kg
        await add("Tomato from the garden", null, tomato, pack(100)); // no supplier
        await setGroupDefault(s, at(2), tomato, ids.tomatoMetro);
        await add("Onion Metro", ids.metro!, onion, pack(120)); // one supplier only: nothing to compare
      });
      const list = await withCompany(db, "a", groupComparison);
      expect(list).toHaveLength(1);
      const g = list[0]!;
      // (3.00 - 2.50) / 2.50 = 20 %
      expect(g).toMatchObject({ group: "Tomato", per: "kg", spreadPercent: 20, leftOut: 2 });
      expect(g.offers.map((o) => [o.vendorName, o.ingredient, o.unitCents, o.cheapest, o.used])).toEqual([
        ["Bio", "Tomato Bio crate", 250, true, false],
        ["Metro", "Tomato Metro", 300, false, true],
      ]);
      // No invoices given: no saving is claimed.
      expect(g.saving).toBeNull();
      // €600 spent on Tomato Metro at 3.00 while Bio asks 2.50: 600 x (1 - 2.50 / 3.00) = €100. The €50 at Bio saves nothing.
      const withSpend = await withCompany(db, "a", (s) =>
        groupComparison(s, {
          spendByIngredient: new Map([
            [ids.tomatoMetro!, 60_000],
            [g.offers[0]!.ingredientId, 5_000],
          ]),
        }),
      );
      expect(withSpend[0]!.saving).toEqual({ spentCents: 65_000, savingCents: 10_000, vendorName: "Bio" });
      expect(toCsv(comparisonTable(withSpend, []), true)).toContain("Price list;Tomato;Metro;Tomato Metro;3;kg;no;20;650;100");
      const csv = toCsv(
        comparisonTable(list, [
          { ingredient: "Salt", per: "kg", spreadPercent: 10, suppliers: [{ vendorName: "Bio", unitCents: 110, cheapest: false }] },
        ]),
        true,
      );
      expect(csv).toContain("Price list;Tomato;Bio;Tomato Bio crate;2,5;kg;yes;20");
      expect(csv).toContain("Invoices;Salt;Bio;Salt;1,1;kg;no;10");
    });

    it("puts two ingredients in a new group in one save, and refuses one that is in a group already", async () => {
      const made = await withCompany(db, "a", async (s) => {
        const a = await createIngredient(s, at(3), { name: "Butter Metro", vendorId: ids.metro!, ...pack(900) });
        const b = await createIngredient(s, at(3), { name: "Butter Bio", vendorId: ids.bio!, ...pack(990) });
        const groupId = await groupTogether(s, at(3), { name: "Butter, any", ingredientIds: [a, b] });
        return { a, b, groupId };
      });
      const groups = await withCompany(db, "a", listGroups);
      expect(groups.find((g) => g.id === made.groupId)).toMatchObject({
        name: "Butter, any",
        defaultIngredientId: made.a,
        ingredients: [
          { id: made.b, name: "Butter Bio" },
          { id: made.a, name: "Butter Metro" },
        ],
      });
      // (9.90 - 9.00) / 9.00 = 10 %
      const butter = (await withCompany(db, "a", groupComparison)).find((g) => g.groupId === made.groupId)!;
      expect(butter.spreadPercent).toBe(10);
      expect(butter.offers.map((o) => [o.vendorName, o.unitCents, o.used])).toEqual([
        ["Metro", 900, true],
        ["Bio", 990, false],
      ]);
      await expect(
        withCompany(db, "a", async (s) => {
          const c = await createIngredient(s, at(3), { name: "Butter salted", ...pack(950) });
          return groupTogether(s, at(3), { name: "Butter again", ingredientIds: [made.a, c] });
        }),
      ).rejects.toThrow("Butter Metro is already in a group");
      await expect(withCompany(db, "a", (s) => groupTogether(s, at(3), { name: "One", ingredientIds: [made.a, made.a] }))).rejects.toThrow(
        "Pick two different ingredients.",
      );
    });
  });
}

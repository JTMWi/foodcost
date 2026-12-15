import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { menuVersionFaults, menuVersionSchema, problems, type MenuVersion } from "@foodcost/till-contract";
import {
  addStation,
  createIngredient,
  draftMenuVersion,
  getMenuVersion,
  InputError,
  listMenuVersions,
  publishMenuVersion,
  saveMenuItem,
  setDishService,
  setDishStation,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `mv-${++n}`, now: 1_765_000_000_000 });
const BE = { country: "BE", currency: "EUR", pricesIncludeTax: true, userId: "u1" };

for (const target of TARGETS) {
  describe(`menu versions on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);
    /** The till fields of a dish, which no screen sets yet. */
    const till = (s: CompanyScope, id: string, set: { product_code?: string | null; department_id?: string | null; open_price?: number }) =>
      s.updateTable("menu_items").set(set).where("id", "=", id).execute();

    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"])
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
      for (const [id, company] of [
        ["site-a", "a"],
        ["site-a2", "a"],
        ["site-b", "b"],
      ] as const)
        await admin.kysely
          .insertInto("sites")
          .values({
            id,
            company_id: company,
            name: id,
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            archived_at: null,
            created_at: 1,
          })
          .execute();
      await a(async (s) => {
        await s
          .insertInto("departments", { id: "dep-food", code: "1", name: "Food", position: 1, archived_at: null, created_at: 1 })
          .execute();
        await s
          .insertInto("departments", { id: "dep-drinks", code: "2", name: "Drinks", position: 2, archived_at: null, created_at: 1 })
          .execute();
        await s
          .insertInto("departments", { id: "dep-unused", code: "9", name: "Unused", position: 3, archived_at: null, created_at: 1 })
          .execute();
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", allergens: { contains: ["milk"], mayContain: [], diet: [] } });
        ids.grill = await addStation(s, ctx(), { siteId: "site-a", name: "Grill" });
        ids.steak = await saveMenuItem(s, ctx(), {
          name: "Steak",
          category: "Mains",
          prices: [
            { channel: "takeaway", priceCents: 2400, vatPercent: 6 },
            { channel: "dine_in", priceCents: 2600, vatPercent: 12 },
          ],
          components: [{ ingredientId: ids.butter, qty: 20, unit: "g" }],
        });
        ids.water = await saveMenuItem(s, ctx(), {
          name: "Water",
          category: "Drinks",
          prices: [{ channel: "dine_in", priceCents: 450, vatPercent: 21 }],
          components: [],
        });
        ids.special = await saveMenuItem(s, ctx(), {
          name: "Dish of the day",
          prices: [{ channel: "dine_in", priceCents: 1800, vatPercent: 12 }],
          components: [],
        });
        ids.odd = await saveMenuItem(s, ctx(), {
          name: "Odd rate",
          prices: [{ channel: "dine_in", priceCents: 500, vatPercent: 9 }],
          components: [],
        });
        ids.bare = await saveMenuItem(s, ctx(), {
          name: "No till fields",
          prices: [{ channel: "dine_in", priceCents: 500, vatPercent: 12 }],
          components: [],
        });
        await till(s, ids.steak, { product_code: "10006", department_id: "dep-food" });
        await till(s, ids.water, { product_code: "20001", department_id: "dep-drinks" });
        await till(s, ids.special, { product_code: "10099", department_id: "dep-food", open_price: 1 });
        await till(s, ids.odd, { product_code: "10100", department_id: "dep-food" });
        await setDishStation(s, ctx(), { siteId: "site-a", menuItemId: ids.steak, stationId: ids.grill });
        await setDishService(s, ctx(), { menuItemId: ids.steak, course: "main", plateMinutes: 14 });
      });
    }, 60_000);
    afterAll(async () => close?.());

    it("a draft says which dishes can't go to a till and why, and changes nothing", async () => {
      const { body, leftOut } = await a((s) => draftMenuVersion(s, "site-a", BE));
      expect(body.products.map((p) => p.code)).toEqual(["10099", "10006", "20001"]);
      expect(leftOut).toEqual([
        { id: ids.bare, name: "No till fields", reasons: ["code", "department"] },
        { id: ids.odd, name: "Odd rate", reasons: ["vat"] },
      ]);
      expect(await a((s) => listMenuVersions(s, "site-a"))).toEqual([]);
    });

    it("publishes version 1 in the contract's shape, with the checksum of exactly what a till receives", async () => {
      const out = await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 5000 }));
      expect(out.isNew).toBe(true);
      expect(out.version).toMatchObject({ siteId: "site-a", number: 1, publishedAt: 5000, publishedBy: "u1", products: 3 });
      expect(out.leftOut.map((l) => l.name)).toEqual(["No till fields", "Odd rate"]);
      const got = (await a((s) => getMenuVersion(s, "site-a", 1)))!;
      expect(createHash("sha256").update(got.snapshot).digest("hex")).toBe(out.version.sha256);
      const v = JSON.parse(got.snapshot) as MenuVersion;
      expect(problems(menuVersionSchema, v)).toEqual([]);
      expect(menuVersionFaults(v)).toEqual([]);
      expect(v.departments).toEqual([
        { id: "dep-food", code: "1", name: "Food" },
        { id: "dep-drinks", code: "2", name: "Drinks" },
      ]);
      expect(v.stations).toEqual([{ id: ids.grill, name: "Grill" }]);
      expect(v.products.find((p) => p.code === "10006")).toEqual({
        id: ids.steak,
        code: "10006",
        name: "Steak",
        kind: "dish",
        departmentId: "dep-food",
        category: "Mains",
        quantityType: "piece",
        openPrice: false,
        description: null,
        course: "main",
        stationId: ids.grill,
        plateMinutes: 14,
        allergens: { known: true, contains: ["milk"], mayContain: [] },
        // 12 % is B and 6 % is C; eating in comes first.
        prices: [
          { channel: "dine_in", priceCents: 2600, vatCode: "B" },
          { channel: "takeaway", priceCents: 2400, vatCode: "C" },
        ],
      });
      // A price typed at the till goes over as 0, with its VAT code.
      expect(v.products.find((p) => p.code === "10099")!.prices).toEqual([{ channel: "dine_in", priceCents: 0, vatCode: "B" }]);
      // Nothing about money a till has no business with.
      expect(got.snapshot).not.toMatch(/cost|margin|target|vendor|supplier/i);
    });

    it("the same menu again is the same version; a changed menu is the next number and the old one stays as it was", async () => {
      const before = (await a((s) => getMenuVersion(s, "site-a", 1)))!;
      const again = await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 6000 }));
      expect(again.isNew).toBe(false);
      expect(again.version).toEqual(before.info);

      await a((s) =>
        saveMenuItem(
          s,
          ctx(),
          { name: "Water", category: "Drinks", prices: [{ channel: "dine_in", priceCents: 480, vatPercent: 21 }], components: [] },
          ids.water,
        ),
      );
      const next = await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 7000 }));
      expect(next.isNew).toBe(true);
      expect(next.version.number).toBe(2);
      expect((await a((s) => listMenuVersions(s, "site-a"))).map((v) => v.number)).toEqual([2, 1]);
      expect(await a((s) => getMenuVersion(s, "site-a", 1))).toEqual(before);
      const latest = JSON.parse((await a((s) => getMenuVersion(s, "site-a", "latest")))!.snapshot) as MenuVersion;
      expect(latest.number).toBe(2);
      expect(latest.products.find((p) => p.code === "20001")!.prices[0]!.priceCents).toBe(480);
      // Saving the dish kept its till fields.
      expect(latest.products.find((p) => p.code === "20001")!.departmentId).toBe("dep-drinks");
    });

    it("numbers per site, and a station of another site is not in this site's version", async () => {
      const other = await a((s) => publishMenuVersion(s, "site-a2", { ...BE, now: 8000 }));
      expect(other.version.number).toBe(1);
      const v = JSON.parse((await a((s) => getMenuVersion(s, "site-a2", 1)))!.snapshot) as MenuVersion;
      expect(v.stations).toEqual([]);
      expect(v.products.find((p) => p.code === "10006")!.stationId).toBeNull();
    });

    it("prices without VAT go over with VAT, since a till sells to guests", async () => {
      const { body } = await a((s) => draftMenuVersion(s, "site-a", { ...BE, pricesIncludeTax: false }));
      // 2600 + 12 % = 2912; 2400 + 6 % = 2544.
      expect(body.products.find((p) => p.code === "10006")!.prices.map((p) => p.priceCents)).toEqual([2912, 2544]);
    });

    it("refuses an unknown site, another company's site and a menu with nothing to sell", async () => {
      await expect(a((s) => publishMenuVersion(s, "nowhere", BE))).rejects.toThrow(InputError);
      await expect(a((s) => publishMenuVersion(s, "site-b", BE))).rejects.toThrow("Choose the site.");
      await expect(withCompany(db, "b", (s) => publishMenuVersion(s, "site-b", BE))).rejects.toThrow("There are no dishes to publish.");
      expect(await withCompany(db, "b", (s) => listMenuVersions(s, "site-a"))).toEqual([]);
      expect(await withCompany(db, "b", (s) => getMenuVersion(s, "site-a", 1))).toBeNull();
    });
  });
}

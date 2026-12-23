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
  listTimedPrices,
  setTimedPrices,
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
    const till = (s: CompanyScope, id: string, set: { product_code?: string | null; menu_group_id?: string | null; open_price?: number }) =>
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
          .insertInto("menu_groups", { id: "grp-food", code: "1", name: "Food", position: 1, archived_at: null, created_at: 1 })
          .execute();
        await s
          .insertInto("menu_groups", { id: "grp-drinks", code: "2", name: "Drinks", position: 2, archived_at: null, created_at: 1 })
          .execute();
        await s
          .insertInto("menu_groups", { id: "dep-unused", code: "9", name: "Unused", position: 3, archived_at: null, created_at: 1 })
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
        await till(s, ids.steak, { product_code: "10006", menu_group_id: "grp-food" });
        await till(s, ids.water, { product_code: "20001", menu_group_id: "grp-drinks" });
        await till(s, ids.special, { product_code: "10099", menu_group_id: "grp-food", open_price: 1 });
        await till(s, ids.odd, { product_code: "10100", menu_group_id: "grp-food" });
        await setDishStation(s, ctx(), { siteId: "site-a", menuItemId: ids.steak, stationId: ids.grill });
        await setDishService(s, ctx(), { menuItemId: ids.steak, course: "main", plateMinutes: 14 });
      });
    }, 60_000);
    afterAll(async () => close?.());

    it("a draft says which dishes can't go to a till and why, and changes nothing", async () => {
      const { body, leftOut } = await a((s) => draftMenuVersion(s, "site-a", BE));
      expect(body.products.map((p) => p.code)).toEqual(["10099", "10006", "20001"]);
      expect(leftOut).toEqual([
        { id: ids.bare, name: "No till fields", reasons: ["menu_group"] },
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
      expect(v.menuGroups).toEqual([
        { id: "grp-food", code: "1", name: "Food" },
        { id: "grp-drinks", code: "2", name: "Drinks" },
      ]);
      expect(v.stations).toEqual([{ id: ids.grill, name: "Grill" }]);
      expect(v.products.find((p) => p.code === "10006")).toEqual({
        id: ids.steak,
        code: "10006",
        name: "Steak",
        kind: "dish",
        menuGroupId: "grp-food",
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
      expect(latest.products.find((p) => p.code === "20001")!.menuGroupId).toBe("grp-drinks");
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

    it("timed prices: only the next version carries them, the published ones stay as they were, and the same menu is the same version", async () => {
      const before = (await a((s) => getMenuVersion(s, "site-a", "latest")))!;
      const happy = {
        label: "Happy hour",
        channel: "dine_in" as const,
        days: [1, 2, 3, 4, 5],
        from: "17:00",
        until: "19:00",
        priceCents: 300,
      };
      const saved = await a((s) => setTimedPrices(s, ids.water!, [happy]));
      expect(saved).toMatchObject([
        { dishName: "Water", label: "Happy hour", days: [1, 2, 3, 4, 5], from: "17:00", until: "19:00", priceCents: 300 },
      ]);
      // Nothing changed for a till yet.
      expect((await a((s) => getMenuVersion(s, "site-a", "latest")))!.snapshot).toBe(before.snapshot);
      const out = await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 9000 }));
      expect(out.isNew).toBe(true);
      expect(out.version.number).toBe(before.info.number + 1);
      const v = JSON.parse((await a((s) => getMenuVersion(s, "site-a", "latest")))!.snapshot) as MenuVersion;
      expect(problems(menuVersionSchema, v)).toEqual([]);
      expect(menuVersionFaults(v)).toEqual([]);
      // The VAT code is the usual price's (21 % is A); a product without timed prices has no such field.
      expect(v.products.find((p) => p.code === "20001")!.timedPrices).toEqual([
        {
          id: saved[0]!.id,
          label: "Happy hour",
          channel: "dine_in",
          days: [1, 2, 3, 4, 5],
          fromMinute: 1020,
          untilMinute: 1140,
          priceCents: 300,
          vatCode: "A",
        },
      ]);
      expect(v.products.find((p) => p.code === "10006")).not.toHaveProperty("timedPrices");
      expect((await a((s) => getMenuVersion(s, "site-a", before.info.number)))!.snapshot).toBe(before.snapshot);
      expect((await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 9100 }))).isNew).toBe(false);
      // Saved with its own id and nothing different, it is not touched; a changed price is the next version.
      await a((s) => setTimedPrices(s, ids.water!, [{ ...happy, id: saved[0]!.id }]));
      expect((await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 9200 }))).isNew).toBe(false);
      await a((s) => setTimedPrices(s, ids.water!, [{ ...happy, id: saved[0]!.id, priceCents: 350 }]));
      expect((await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 9300 }))).isNew).toBe(true);
      // A price kept without VAT goes over with it, like the usual one: 300 + 21 % = 363.
      await a((s) => setTimedPrices(s, ids.water!, [{ ...happy, id: saved[0]!.id }]));
      const gross = await a((s) => draftMenuVersion(s, "site-a", { ...BE, pricesIncludeTax: false }));
      expect(gross.body.products.find((p) => p.code === "20001")!.timedPrices![0]!.priceCents).toBe(363);
    });

    it("timed prices: refuses what makes no sense, and a dish of another business", async () => {
      const ok = { label: "Late", channel: "dine_in" as const, days: [5], from: "22:00", until: "24:00", priceCents: 200 };
      const refuse = (items: unknown, dish = ids.water!) => a((s) => setTimedPrices(s, dish, items));
      await expect(refuse([{ ...ok, label: " " }])).rejects.toThrow(/name/);
      await expect(refuse([{ ...ok, channel: "takeaway" }])).rejects.toThrow(/no usual price/);
      await expect(refuse([{ ...ok, days: [] }])).rejects.toThrow(/days/);
      await expect(refuse([{ ...ok, days: [8] }])).rejects.toThrow(/days/);
      await expect(refuse([{ ...ok, from: "25:00" }])).rejects.toThrow(/times/);
      await expect(refuse([{ ...ok, from: "19:00", until: "18:00" }])).rejects.toThrow(/end after/);
      await expect(refuse([{ ...ok, priceCents: -1 }])).rejects.toThrow(/amount/);
      await expect(refuse([{ ...ok, priceCents: 2.5 }])).rejects.toThrow(/amount/);
      await expect(refuse([ok, { ...ok, label: "Also", from: "23:00", until: "24:00" }])).rejects.toThrow(/same time/);
      await expect(refuse([ok], ids.special!)).rejects.toThrow(/typed at the till/);
      await expect(refuse("no")).rejects.toThrow(/list/);
      await expect(refuse([ok], "nope")).rejects.toThrow(/not here/);
      await expect(withCompany(db, "b", (s) => setTimedPrices(s, ids.water!, [ok]))).rejects.toThrow(/not here/);
      // The one it had is still there, and an empty list takes it away.
      expect(await a((s) => listTimedPrices(s))).toHaveLength(1);
      expect(await a((s) => setTimedPrices(s, ids.water!, []))).toEqual([]);
      expect(await a((s) => listTimedPrices(s))).toEqual([]);
    });
    it("a dish with a menu group and a price but no code gets the next free number: shown in the draft, kept only when published", async () => {
      const id = await a((s) =>
        saveMenuItem(s, ctx(), { name: "Zebra cake", prices: [{ channel: "dine_in", priceCents: 400, vatPercent: 12 }], components: [] }),
      );
      const code = (draft: Awaited<ReturnType<typeof draftMenuVersion>>) => draft.body.products.find((p) => p.id === id)?.code;
      await a((s) => till(s, id, { menu_group_id: "grp-food" }));
      const before = await a((s) => draftMenuVersion(s, "site-a", BE));
      expect(before.leftOut.map((l) => l.name)).not.toContain("Zebra cake");
      expect(code(before)).toBe("20002");
      const stored = () => a((s) => s.selectFrom("menu_items").select("product_code").where("id", "=", id).executeTakeFirstOrThrow());
      expect(await stored()).toEqual({ product_code: null });
      expect((await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 20_000 }))).isNew).toBe(true);
      expect(await stored()).toEqual({ product_code: "20002" });
      // The same menu again: the number it got stays, and nothing new is made.
      expect(code(await a((s) => draftMenuVersion(s, "site-a", BE)))).toBe("20002");
      expect((await a((s) => publishMenuVersion(s, "site-a", { ...BE, now: 20_100 }))).isNew).toBe(false);
    });
  });
}

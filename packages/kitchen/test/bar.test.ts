import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  getMenuItem,
  listMenuGroups,
  listMenuItems,
  listStations,
  saveMenuGroups,
  saveMenuItem,
  setTillFields,
  setUpBar,
} from "../src/index.ts";

/* Setting up a bar (ADR 0045) and the food cost target of a menu group. */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `tf-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`bar on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);
    const dish = (name: string) =>
      a((s) => saveMenuItem(s, ctx(), { name, prices: [{ channel: "dine_in", priceCents: 1000, vatPercent: 12 }], components: [] }));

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
      await admin.kysely
        .insertInto("sites")
        .values({
          id: "site-a",
          company_id: "a",
          name: "site-a",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      ids.gin = await dish("Gin and tonic");
      ids.steak = await dish("Steak");
    });
    afterAll(async () => close());

    const settings = { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 } };
    const targetOf = async (id: string) =>
      (await a((s) => listMenuItems(s, { withCosts: false, pricesIncludeTax: true, settings }))).find((m) => m.id === id)!.targetPercent;

    it("makes the Bar station and the drink menu groups once, and leaves what is there alone", async () => {
      await a((s) =>
        saveMenuGroups(s, ctx(), [
          { code: "1", name: "Food" },
          { code: "BAR-WINE", name: "House wine" },
        ]),
      );
      const first = await a((s) => setUpBar(s, ctx(), { siteId: "site-a" }));
      // Wine is skipped: its code is taken. The other four are new.
      expect(first).toEqual({ stations: 1, menuGroups: 4 });
      const groups = await a(listMenuGroups);
      expect(groups.map((g) => [g.code, g.name, g.targetPercent])).toEqual([
        ["1", "Food", null],
        ["BAR-WINE", "House wine", null],
        ["BAR-COCKTAILS", "Cocktails", 22],
        ["BAR-SPIRITS", "Spirits", 18],
        ["BAR-BEER", "Beer", 22],
        ["BAR-SOFT", "Soft drinks", 22],
      ]);
      expect((await a((s) => listStations(s, "site-a"))).map((x) => x.name)).toEqual(["Bar"]);
      expect(await a((s) => setUpBar(s, ctx(), { siteId: "site-a" }))).toEqual({ stations: 0, menuGroups: 0 });
    });

    it("holds a dish to its menu group's target, unless it has its own, and to the company's without a group", async () => {
      const spirits = (await a(listMenuGroups)).find((g) => g.code === "BAR-SPIRITS")!;
      expect(await targetOf(ids.gin!)).toBe(30);
      await a((s) => setTillFields(s, { menuItemId: ids.gin, menuGroupId: spirits.id }));
      expect(await targetOf(ids.gin!)).toBe(18);
      const view = await a((s) => getMenuItem(s, ids.gin!, { withCosts: false, withPrices: true, pricesIncludeTax: true, settings }));
      expect(view!.targetPercent).toBe(18);
      expect(view!.ownTargetPercent).toBeNull();
      // The dish's own target wins over the group's.
      await a((s) =>
        saveMenuItem(
          s,
          ctx(),
          {
            name: "Gin and tonic",
            targetPercent: 25,
            prices: [{ channel: "dine_in", priceCents: 1000, vatPercent: 21 }],
            components: [],
          },
          ids.gin,
        ),
      );
      expect(await targetOf(ids.gin!)).toBe(25);
      // A dish in no group keeps the company's target.
      expect(await targetOf(ids.steak!)).toBe(30);
    });

    it("saves, keeps and clears a group's target, and refuses one that is not a percentage", async () => {
      const spirits = (await a(listMenuGroups)).find((g) => g.code === "BAR-SPIRITS")!;
      // Left out = unchanged.
      await a(async (s) =>
        saveMenuGroups(
          s,
          ctx(),
          (await listMenuGroups(s)).map((g) => ({ id: g.id, code: g.code, name: g.name })),
        ),
      );
      expect((await a(listMenuGroups)).find((g) => g.id === spirits.id)!.targetPercent).toBe(18);
      const all = await a(listMenuGroups);
      await a((s) =>
        saveMenuGroups(
          s,
          ctx(),
          all.map((g) => (g.id === spirits.id ? { ...g, targetPercent: 16.5 } : { id: g.id, code: g.code, name: g.name })),
        ),
      );
      expect((await a(listMenuGroups)).find((g) => g.id === spirits.id)!.targetPercent).toBe(16.5);
      await a((s) =>
        saveMenuGroups(
          s,
          ctx(),
          all.map((g) => (g.id === spirits.id ? { ...g, targetPercent: null } : { id: g.id, code: g.code, name: g.name })),
        ),
      );
      expect((await a(listMenuGroups)).find((g) => g.id === spirits.id)!.targetPercent).toBeNull();
      await expect(
        a((s) =>
          saveMenuGroups(
            s,
            ctx(),
            all.map((g) => ({ ...g, targetPercent: 150 })),
          ),
        ),
      ).rejects.toThrow(/percentage from 1 to 99/);
    });
  });
}

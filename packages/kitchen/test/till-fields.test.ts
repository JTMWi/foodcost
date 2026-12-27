import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { InputError, listMenuGroups, publishMenuVersion, saveMenuGroups, saveMenuItem, setTillFields, tillDishes } from "../src/index.ts";

/*
 * The till fields of a dish (ADR 0010, 0011). The cases that matter: two products never share a product code, a code a till ever
 * got is never given to another product (also after its dish is gone), and a published dish keeps its code.
 */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `tf-${++n}`, now: 1_765_000_000_000 });
const BE = { country: "BE", currency: "EUR", pricesIncludeTax: true, userId: "u1" };

for (const target of TARGETS) {
  describe(`till fields on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);
    const refusal = async (fn: (s: CompanyScope) => Promise<unknown>) => {
      try {
        await a(fn);
      } catch (e) {
        if (e instanceof InputError) return e.message;
        throw e;
      }
      return null;
    };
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
      ids.steak = await dish("Steak");
      ids.soup = await dish("Soup");
      ids.cake = await dish("Cake");
    });
    afterAll(async () => close());

    it("saves the menu groups in order, archives one that is left out and brings it back by its code", async () => {
      const first = await a((s) =>
        saveMenuGroups(s, ctx(), [
          { code: "1", name: "Food" },
          { code: "2", name: " Drinks " },
        ]),
      );
      expect(first.map((d) => [d.code, d.name])).toEqual([
        ["1", "Food"],
        ["2", "Drinks"],
      ]);
      ids.food = first[0]!.id;
      ids.drinks = first[1]!.id;
      // Renamed and moved by id; Food is left out.
      const second = await a((s) => saveMenuGroups(s, ctx(), [{ id: ids.drinks, code: "2", name: "Bar" }]));
      expect(second).toEqual([{ id: ids.drinks, code: "2", name: "Bar", targetPercent: null }]);
      const third = await a((s) =>
        saveMenuGroups(s, ctx(), [
          { code: "1", name: "Kitchen" },
          { id: ids.drinks, code: "2", name: "Bar", targetPercent: null },
        ]),
      );
      expect(third).toEqual([
        { id: ids.food, code: "1", name: "Kitchen", targetPercent: null },
        { id: ids.drinks, code: "2", name: "Bar", targetPercent: null },
      ]);
      expect(await withCompany(db, "b", listMenuGroups)).toEqual([]);
    });

    it("refuses a list with a code or a name twice, or a code a till can't take", async () => {
      const two = (x: object, y: object) => refusal((s) => saveMenuGroups(s, ctx(), [x, y]));
      expect(await two({ code: "9", name: "A" }, { code: "9", name: "B" })).toBe("The code 9 is in the list twice.");
      expect(await two({ code: "8", name: "Same" }, { code: "9", name: "same" })).toBe('"Same" is in the list twice.');
      expect(await refusal((s) => saveMenuGroups(s, ctx(), [{ code: "a b", name: "A" }]))).toMatch(/Give "A" a code/);
      expect(await refusal((s) => saveMenuGroups(s, ctx(), [{ code: "1", name: "" }]))).toMatch(/Give every menu group a name/);
      expect(await refusal((s) => saveMenuGroups(s, ctx(), "x"))).toBe("Send the list of menu groups.");
      expect((await a(listMenuGroups)).length).toBe(2);
    });

    it("gives a dish a code and a menu group, and leaves alone what is not sent", async () => {
      await a((s) => setTillFields(s, { menuItemId: ids.steak, productCode: " 100 ", menuGroupId: ids.food }));
      await a((s) => setTillFields(s, { menuItemId: ids.steak, menuGroupId: ids.drinks }));
      await a((s) => setTillFields(s, { menuItemId: ids.soup, productCode: "A-7" }));
      const { dishes, nextCode } = await a(tillDishes);
      expect(dishes).toEqual([
        { id: ids.cake, name: "Cake", category: null, productCode: null, menuGroupId: null, codeFixed: false },
        { id: ids.soup, name: "Soup", category: null, productCode: "A-7", menuGroupId: null, codeFixed: false },
        { id: ids.steak, name: "Steak", category: null, productCode: "100", menuGroupId: ids.drinks, codeFixed: false },
      ]);
      expect(nextCode).toBe("101");
      // Saving the dish's own form keeps both.
      await a((s) =>
        saveMenuItem(
          s,
          ctx(),
          { name: "Steak", prices: [{ channel: "dine_in", priceCents: 1100, vatPercent: 12 }], components: [] },
          ids.steak,
        ),
      );
      expect((await a(tillDishes)).dishes[2]).toMatchObject({ productCode: "100", menuGroupId: ids.drinks });
    });

    it("never lets two products share a code, capitals or not", async () => {
      expect(await refusal((s) => setTillFields(s, { menuItemId: ids.cake, productCode: "100" }))).toBe(
        "The code 100 is the code of Steak. Two products never share a code.",
      );
      expect(await refusal((s) => setTillFields(s, { menuItemId: ids.cake, productCode: "a-7" }))).toBe(
        "The code a-7 is the code of Soup. Two products never share a code.",
      );
      expect(await refusal((s) => setTillFields(s, { menuItemId: ids.cake, productCode: "no spaces" }))).toMatch(
        /A product code is 1 to 20/,
      );
      expect(await refusal((s) => setTillFields(s, { menuItemId: ids.cake, menuGroupId: "nope" }))).toBe(
        "Choose a menu group from the list.",
      );
      expect(await refusal((s) => setTillFields(s, { menuItemId: "nope", productCode: "5" }))).toBe("That dish is no longer on the menu.");
    });

    it("lets a code change until a till got it; then the dish keeps it and nobody else ever gets it", async () => {
      await a((s) => setTillFields(s, { menuItemId: ids.soup, productCode: "200", menuGroupId: ids.food }));
      const made = await a((s) => publishMenuVersion(s, "site-a", BE));
      expect(made.isNew).toBe(true);
      const { dishes } = await a(tillDishes);
      expect(dishes.map((d) => [d.name, d.codeFixed])).toEqual([
        ["Cake", false],
        ["Soup", true],
        ["Steak", true],
      ]);
      expect(await refusal((s) => setTillFields(s, { menuItemId: ids.soup, productCode: "201" }))).toBe(
        "Soup was published to a till with the code 200, so it keeps that code. For another code, make a new dish.",
      );
      expect(await refusal((s) => setTillFields(s, { menuItemId: ids.soup, productCode: "" }))).toMatch(/keeps that code/);
      // Its menu group may still change, and sending the same code is no change.
      await a((s) => setTillFields(s, { menuItemId: ids.soup, productCode: "200", menuGroupId: ids.drinks }));

      // The soup is deleted for good: its code stays taken, and the next free number skips it.
      await a((s) => s.deleteFrom("menu_items").where("id", "=", ids.soup!).execute());
      expect(await refusal((s) => setTillFields(s, { menuItemId: ids.cake, productCode: "200" }))).toBe(
        "The code 200 was used for a product that a till knows. A code is never given to another product.",
      );
      expect((await a(tillDishes)).nextCode).toBe("201");
      await a((s) => setTillFields(s, { menuItemId: ids.cake, productCode: "201" }));
      // Another business has its own codes.
      const other = await withCompany(db, "b", (s) =>
        saveMenuItem(s, ctx(), { name: "Steak", prices: [{ channel: "dine_in", priceCents: 1000, vatPercent: 12 }], components: [] }),
      );
      await withCompany(db, "b", (s) => setTillFields(s, { menuItemId: other, productCode: "200" }));
    });
  });
}

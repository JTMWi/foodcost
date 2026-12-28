import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addCookbook, listCookbooks, saveRecipe, setRecipeCookbooks } from "@foodcost/kitchen";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/* Cookbooks and which recipes are on them travel in the backup, and follow the ids when the backup goes into another business. */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `cb${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`cookbooks in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let stew = "";
    let soups = "";
    const fileOf = async (c: string) => encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c), Date.now(), null)), "");
    const shelves = (c: string) => withCompany(db, c, async (s) => (await listCookbooks(s)).map((b) => `${b.name}: ${b.recipeIds.length}`));

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"])
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: `Business ${c}`,
            slug: c,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
      await withCompany(db, "a", async (s) => {
        stew = await saveRecipe(s, ctx(), { name: "Beef stew", servings: 4, lines: [] });
        soups = await addCookbook(s, ctx(), { name: "Soups" });
        const stews = await addCookbook(s, ctx(), { name: "Stews" });
        await setRecipeCookbooks(s, ctx(), stew, [stews, soups]);
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("shows no difference with the same business, and brings the cookbooks and their recipes back after a delete", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      expect(b.tables.cookbooks).toHaveLength(2);
      expect(b.tables.cookbook_recipes).toHaveLength(2);
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("cookbook_recipes").execute();
        await s.deleteFrom("cookbooks").execute();
      });
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      expect(await shelves("a")).toEqual(["Soups: 1", "Stews: 1"]);
    });

    it("gives the links the new ids in another business", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      expect(await shelves("b")).toEqual(["Soups: 1", "Stews: 1"]);
      const there = await withCompany(db, "b", (s) => listCookbooks(s));
      expect(there.find((c) => c.name === "Soups")!.id).not.toBe(soups);
    });
  });
}

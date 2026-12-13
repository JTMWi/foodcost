import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { getPersonSetting, setPersonSetting } from "../src/index.ts";

/* What a person chose for themselves (ADR 0028): per person and business, never visible to another business. */
for (const target of TARGETS) {
  describe(`person settings on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
        await admin.kysely
          .insertInto("companies")
          .values({
            id,
            name: id,
            slug: id,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
    }, 30_000);
    afterAll(async () => close?.());

    it("keeps one value per person, changes it, and takes it back", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await getPersonSetting(s, "ann", "recipe.showNutrition")).toBeNull();
        await setPersonSetting(s, "ann", "recipe.showNutrition", "1", 10);
        await setPersonSetting(s, "bob", "recipe.showNutrition", "0", 10);
        expect(await getPersonSetting(s, "ann", "recipe.showNutrition")).toBe("1");
        expect(await getPersonSetting(s, "bob", "recipe.showNutrition")).toBe("0");
        await setPersonSetting(s, "ann", "recipe.showNutrition", "0", 20);
        expect(await getPersonSetting(s, "ann", "recipe.showNutrition")).toBe("0");
        await setPersonSetting(s, "ann", "recipe.showNutrition", null);
        expect(await getPersonSetting(s, "ann", "recipe.showNutrition")).toBeNull();
        expect(await getPersonSetting(s, "bob", "recipe.showNutrition")).toBe("0");
      });
    });

    it("never shows one business the choice of the same person in another", async () => {
      await withCompany(db, "a", (s) => setPersonSetting(s, "cy", "recipe.showNutrition", "1"));
      expect(await withCompany(db, "b", (s) => getPersonSetting(s, "cy", "recipe.showNutrition"))).toBeNull();
      await withCompany(db, "b", (s) => setPersonSetting(s, "cy", "recipe.showNutrition", "0"));
      expect(await withCompany(db, "a", (s) => getPersonSetting(s, "cy", "recipe.showNutrition"))).toBe("1");
    });
  });
}

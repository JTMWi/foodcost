import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { saveRecipe } from "@foodcost/kitchen";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/* The meal plan travels in the file with the menu part, and comes back only into its own business, only what is gone. */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `mp${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`the meal plan in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const fileOf = async (c: string) => encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c), Date.now(), null)), "");
    const dishes = (c: string) =>
      withCompany(db, c, (s) =>
        s
          .selectFrom("meal_plan_entries")
          .innerJoin("meal_slots", "meal_slots.id", "meal_plan_entries.slot_id")
          .select([
            "meal_slots.name as meal",
            "meal_plan_entries.day as day",
            "meal_plan_entries.recipe_id as recipe",
            "meal_plan_entries.note as note",
          ])
          .orderBy("meal_plan_entries.day")
          .orderBy("meal_plan_entries.note")
          .execute(),
      );
    let stew = "";

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"]) {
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
            clock_rules: null,
            archived_at: null,
            created_at: 1,
          })
          .execute();
      }
      await withCompany(db, "a", async (s) => {
        stew = await saveRecipe(s, ctx(), { name: "Beef stew", servings: 4, lines: [] });
        for (const [id, name, position] of [
          ["lunch", "Lunch", 1],
          ["dinner", "Dinner", 2],
        ] as const)
          await s.insertInto("meal_slots", { id, name, name_key: name.toLowerCase(), position }).execute();
        await s
          .insertInto("meal_plan_entries", {
            id: "e1",
            site_id: "site-a",
            day: "2026-12-29",
            slot_id: "lunch",
            recipe_id: stew,
            note: null,
            servings: 8,
            position: 1,
            created_at: 1,
          })
          .execute();
        await s
          .insertInto("meal_plan_entries", {
            id: "e2",
            site_id: "site-a",
            day: "2026-12-30",
            slot_id: "dinner",
            recipe_id: null,
            note: "Buffet",
            servings: 20,
            position: 1,
            created_at: 2,
          })
          .execute();
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("is in the file, and the same business shows no difference", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      expect(b.tables.meal_slots).toHaveLength(2);
      expect(b.tables.meal_plan_entries).toHaveLength(2);
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
    });

    it("comes back after a delete, with the recipe where it was", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("meal_plan_entries").execute();
        await s.deleteFrom("meal_slots").execute();
      });
      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      expect(done.meals).toBe(4);
      expect(await dishes("a")).toEqual([
        { meal: "Lunch", day: "2026-12-29", recipe: stew, note: null },
        { meal: "Dinner", day: "2026-12-30", recipe: null, note: "Buffet" },
      ]);
    });

    it("brings back only the dish that is gone and leaves the one that is here", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "a", (s) => s.deleteFrom("meal_plan_entries").where("id", "=", "e1").execute());
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      expect((await dishes("a")).map((d) => d.meal)).toEqual(["Lunch", "Dinner"]);
    });

    it("is not put into another business", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer)).catch(() => undefined);
      expect(await dishes("b")).toEqual([]);
    });
  });
}

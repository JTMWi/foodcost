import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createGroup,
  createIngredient,
  getAllergenDisplay,
  getOptions,
  getRecipe,
  InputError,
  listIngredients,
  saveRecipe,
  setOptions,
  updateIngredient,
} from "../src/index.ts";

/* ADR 0028: who checked an ingredient's allergens, the switch, the marks on recipe lines and the list of what brings each allergen in. */
const NOW = 1_765_000_000_000;
let n = 0;
const ctx = (userId = "u1", now = NOW): ChangeContext => ({ userId, source: "app", batchId: `ad-${++n}`, now });
const SERVER = { historyKeepMonths: 12 };

for (const target of TARGETS) {
  describe(`allergen display on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const co = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);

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
      await co(async (s) => {
        ids.flour = await createIngredient(s, ctx(), {
          name: "Flour",
          allergens: { contains: ["gluten"], mayContain: ["sesame"], diet: [] },
        });
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", allergens: { contains: ["milk"], mayContain: [], diet: [] } });
        ids.water = await createIngredient(s, ctx(), { name: "Water", allergens: { contains: [], mayContain: [], diet: [] } });
        ids.salt = await createIngredient(s, ctx(), { name: "Sea salt" });
        ids.fat = await createGroup(s, ctx(), { name: "Fat", defaultIngredientId: ids.butter! });
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 2,
          lines: [
            { ingredientId: ids.flour!, qty: 200, unit: "g" },
            { ingredientId: ids.water!, qty: 100, unit: "ml" },
            { groupId: ids.fat!, qty: 20, unit: "g" },
            { ingredientId: ids.salt!, qty: 2, unit: "g" },
          ],
        });
        ids.loaf = await saveRecipe(s, ctx(), {
          name: "Loaf",
          servings: 1,
          lines: [{ subRecipeId: ids.dough!, qty: 1, unit: "serving" }],
        });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("is off for a business that never chose, and then sends no detail and no marks", async () => {
      expect(await co((s) => getAllergenDisplay(s))).toBe(false);
      expect((await co((s) => getOptions(s, SERVER))).allergenDisplay).toBe(false);
      const r = (await co((s) => getRecipe(s, ids.dough!, { withCosts: false })))!;
      expect(r.labels.allergens.detail).toBeUndefined();
      expect(r.lines.every((l) => l.allergens === undefined)).toBe(true);
    });

    it("records who saved a list, when, and from where, and only a changed list counts as a new check", async () => {
      const first = (await co((s) => listIngredients(s, { withPrices: false }))).find((i) => i.id === ids.flour);
      expect(first!.allergenCheck).toEqual({ byUserId: "u1", at: NOW, source: "typed by hand", recheckAt: null });
      // Saved again by someone else with the same list: nothing changes.
      await co((s) =>
        updateIngredient(s, ctx("u2", NOW + 1000), ids.flour!, {
          allergens: { contains: ["gluten"], mayContain: ["sesame"], diet: [] },
          category: "Dry",
        }),
      );
      let f = (await co((s) => listIngredients(s, { withPrices: false }))).find((i) => i.id === ids.flour);
      expect(f!.allergenCheck).toEqual({ byUserId: "u1", at: NOW, source: "typed by hand", recheckAt: null });
      // A changed list is a new check by the new person, with the source they name.
      await co((s) =>
        updateIngredient(s, ctx("u2", NOW + 2000), ids.flour!, {
          allergens: { contains: ["gluten", "eggs"], mayContain: [], diet: [] },
          allergenSource: "Open Food Facts 3017620422003",
        }),
      );
      f = (await co((s) => listIngredients(s, { withPrices: false }))).find((i) => i.id === ids.flour);
      expect(f!.allergenCheck).toEqual({ byUserId: "u2", at: NOW + 2000, source: "Open Food Facts 3017620422003", recheckAt: null });
      // Back to "not checked" clears all three; an ingredient never checked has none.
      await co((s) => updateIngredient(s, ctx("u2", NOW + 3000), ids.flour!, { allergens: null }));
      f = (await co((s) => listIngredients(s, { withPrices: false }))).find((i) => i.id === ids.flour);
      expect(f!.allergens).toBeNull();
      expect(f!.allergenCheck).toBeNull();
      const salt = (await co((s) => listIngredients(s, { withPrices: false }))).find((i) => i.id === ids.salt);
      expect(salt!.allergenCheck).toBeNull();
      await co((s) =>
        updateIngredient(s, ctx("u1"), ids.flour!, { allergens: { contains: ["gluten"], mayContain: ["sesame"], diet: [] } }),
      );
    });

    it("with the display on, marks every line and says which ingredient brings each allergen in (hand-worked)", async () => {
      await co((s) => setOptions(s, ctx(), { allergenDisplay: true }, SERVER));
      expect(await co((s) => getAllergenDisplay(s))).toBe(true);
      const r = (await co((s) => getRecipe(s, ids.dough!, { withCosts: false })))!;
      // Lines in order: flour (gluten, may sesame), water (checked, none), butter by its group (milk), salt (not checked).
      expect(r.lines.map((l) => [l.name, l.allergens])).toEqual([
        ["Flour", { status: "contains", contains: ["gluten"], mayContain: ["sesame"] }],
        ["Water", { status: "none", contains: [], mayContain: [] }],
        ["Fat", { status: "contains", contains: ["milk"], mayContain: [] }],
        ["Sea salt", { status: "unchecked", contains: [], mayContain: [] }],
      ]);
      // The detail names the line as the recipe writes it (a group by its name), the traces, who is checked none, and who is not checked.
      expect(r.labels.allergens.detail).toEqual({
        contains: [
          { allergen: "gluten", from: ["Flour"] },
          { allergen: "milk", from: ["Fat"] },
        ],
        mayContain: [{ allergen: "sesame", from: ["Flour"] }],
        none: ["Water"],
        notChecked: ["Sea salt"],
      });
      // Not checked stays visible: nothing here says the dough is free of anything.
      expect(r.labels.allergens.notChecked).toEqual(["Sea salt"]);
    });

    it("reads a recipe inside a recipe, and a line of it is checked only when everything in it is", async () => {
      const r = (await co((s) => getRecipe(s, ids.loaf!, { withCosts: false })))!;
      expect(r.lines[0]!.allergens).toEqual({ status: "unchecked", contains: ["gluten", "milk"], mayContain: ["sesame"] });
      expect(r.labels.allergens.detail!.contains.map((x) => x.allergen)).toEqual(["gluten", "milk"]);
      // Once the salt is checked and has none, the sub-recipe reads as "contains".
      await co((s) => updateIngredient(s, ctx(), ids.salt!, { allergens: { contains: [], mayContain: [], diet: [] } }));
      const after = (await co((s) => getRecipe(s, ids.loaf!, { withCosts: false })))!;
      expect(after.lines[0]!.allergens!.status).toBe("contains");
      expect(after.labels.allergens.detail!.notChecked).toEqual([]);
      expect(after.labels.allergens.detail!.none).toEqual(["Sea salt", "Water"]);
    });

    it("refuses to record 'contains none' for someone who may not confirm, but lets them list what it contains", async () => {
      const no = { mayConfirm: false };
      await expect(
        co((s) => createIngredient(s, ctx(), { name: "Sugar", allergens: { contains: [], mayContain: [], diet: [] } }, no)),
      ).rejects.toThrow(InputError);
      await co((s) => createIngredient(s, ctx(), { name: "Sugar", allergens: { contains: ["gluten"], mayContain: [], diet: [] } }, no));
      await co((s) => createIngredient(s, ctx(), { name: "Plain sugar" }, no));
      // A list that already says none can be saved again by them (same list), but not be made "none" from a list with allergens.
      await co((s) =>
        updateIngredient(s, ctx(), ids.water!, { allergens: { contains: [], mayContain: [], diet: [] }, category: "Wet" }, no),
      );
      await expect(
        co((s) => updateIngredient(s, ctx(), ids.butter!, { allergens: { contains: [], mayContain: [], diet: [] } }, no)),
      ).rejects.toThrow(/may confirm allergens/);
      // The switch off: nothing changes for anyone.
      await co((s) => setOptions(s, ctx(), { allergenDisplay: false }, SERVER));
      await co((s) => updateIngredient(s, ctx(), ids.butter!, { allergens: { contains: [], mayContain: [], diet: [] } }, no));
    });

    it("takes only on or off for the switch", async () => {
      await expect(co((s) => setOptions(s, ctx(), { allergenDisplay: "yes" }, SERVER))).rejects.toThrow(InputError);
    });
  });
}

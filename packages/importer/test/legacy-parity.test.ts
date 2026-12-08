import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { extractRecipe, match, mealieSource, newName, parseLine, statedNutrition, unitFromMealie, type Named } from "../src/index.ts";

/** Characterisation: the importer must read lines, pages and Mealie recipes the way legacy/importer.js does. */
const require = createRequire(import.meta.url);
const I = require("../../../legacy/importer.js");
const FIXTURE = new URL("../../../legacy/ci/fixtures/recipetineats-pancakes.html", import.meta.url);

const LINES = [
  "2 1/2 cups all-purpose flour, sifted", "1½ tsp salt", "200g butter, softened", "3 large eggs", "1 (14 oz) can chopped tomatoes",
  "2 x 400 g tomatoes", "2 el olijfolie", "250 gram bloem", "2 dl melk", "2-3 cloves garlic, minced", "Salt and pepper to taste",
  "a pinch of salt", "100 ml (about 1/2 cup) milk", "1 3/4 cups cups milk", "4 tsp butter (, melted)", "½ theelepel zout",
  "1 kg aardappelen - geschild", "3 teentjes knoflook", "1 blik tomatenblokjes (400 g)", "2 fl oz cream", "1 fluid ounce rum",
  "10 mg saffron", "1.5 l water", "1,5 kg kip", "2 tot 3 uien", "een snufje peper", "A handful of basil leaves", "• 4 eggs",
  "1 bunch parsley", "2 sprigs thyme", "3/4 cup sugar", "2 lbs. potatoes", "8 oz. cheese", "1 tbsp. honey", "2 stuks paprika",
  "Olive oil, for frying", "1 cup and 2 tbsp flour", "6 slices bacon, chopped", "400&nbsp;g pasta", "1 kopje rijst", "5 cl gin",
  "2 to 3 tbsp lemon juice", "1 pkg yeast", "1 (about 200 g) block feta", "12 ounces spaghetti", "a dash of tabasco", "1 1/2 teaspoons baking powder",
  "", "   ", "of ricotta", "3 ½ cups stock", "2—3 apples", "100 g de boter", "Fresh herbs (optional)",
];

describe("importer parity with the current app", () => {
  it("parses ingredient lines the same way", () => {
    const page = extractRecipe(readFileSync(FIXTURE, "utf8"), "https://www.recipetineats.com/pancake-recipe/")!;
    for (const line of [...LINES, ...page.ingredients.map(String)]) {
      const ours = parseLine(line);
      const theirs = I.parseLine(line);
      expect({ ...ours, range: !!ours.range }, line).toEqual({ ...theirs, range: !!theirs.range });
    }
  });

  it("matches against the price list the same way", () => {
    const list = ["Flour", "Olive oil", "Eggs", "Butter, unsalted", "Onion", "Red onions", "Tomatoes (canned)", "Garlic", "Milk", "Oat milk", "Sea salt", "Salt"];
    const names: Named[] = list.map((name, i) => ({ id: `i${i}`, name, kind: i % 5 === 4 ? "group" : "ingredient" }));
    for (const q of ["all-purpose flour", "large eggs", "flour", "saffron", "chopped tomatoes", "red onion", "garlic cloves", "milk", "salt", "unsalted butter", "", "extra virgin olive oil", "oats"]) {
      const ours = match(q, names);
      const theirs = I.match(q, names.map((n) => ({ name: n.name, kind: n.kind })));
      expect([ours.type, ours.pick?.name ?? "", ours.score, ours.candidates.map((c) => [c.name, c.score])], q)
        .toEqual([theirs.type, theirs.name ?? "", theirs.score ?? 0, theirs.candidates.map((c: { name: string; score: number }) => [c.name, c.score])]);
      expect(newName(q)).toBe(I.newName(q));
    }
  });

  it("reads web pages and stated nutrition the same way", () => {
    const html = readFileSync(FIXTURE, "utf8");
    const url = "https://www.recipetineats.com/pancake-recipe/";
    const ours = extractRecipe(html, url)!;
    const theirs = I.extractRecipe(html, url);
    expect([ours.name, ours.servings, ours.ingredients, ours.steps, ours.images, ours.description]).toEqual([theirs.name, theirs.servings, theirs.ingredients, theirs.steps, theirs.images, theirs.description]);
    expect(extractRecipe("<html><body>hello</body></html>", "http://x.test/")).toBeNull();
    const KEYS: Record<string, string> = { kcal: "energyKcal", fat: "fat", sat: "saturates", carb: "carbohydrate", sugar: "sugars", fiber: "fibre", protein: "protein", salt: "salt" };
    for (const n of [{ calories: "250 kcal", sodiumContent: "400 mg", fatContent: "10 g" }, { energy: "1000 kJ", proteinContent: "1200 mg" }, { sodiumContent: 300 }, {}, null, theirs.nutrition && {}]) {
      const t = I.statedNutrition(n);
      const mapped = t ? Object.fromEntries(Object.entries(t).filter(([, v]) => v != null).map(([k, v]) => [KEYS[k], v])) : null;
      expect(statedNutrition(n)).toEqual(mapped && Object.keys(mapped).length ? mapped : null);
    }
  });

  it("reads Mealie recipes and units the same way", () => {
    const r = {
      name: "Tomato soup", recipeServings: 4, description: "<p>Warm</p>",
      recipeIngredient: [
        { quantity: 2, unit: { name: "tablespoon", abbreviation: "tbsp" }, food: { name: "olive oil" }, note: "", display: "2 tbsp olive oil" },
        { quantity: 800, unit: { name: "gram" }, food: { name: "Tomatoes" }, note: "canned", display: "800 gram Tomatoes canned" },
        { quantity: 1, unit: null, food: { name: "onion" }, display: "1 onion" },
        { quantity: 0, unit: null, food: null, note: "salt to taste", disableAmount: true, display: "salt to taste" },
        "1 l water",
      ],
      recipeInstructions: [{ title: "Start", text: "Fry the onion." }, { text: "Add tomatoes." }],
      nutrition: { calories: "120", fatContent: "5" },
    };
    const ours = mealieSource(r);
    const theirs = I.mealieDraft(r);
    expect([ours.name, ours.servings, ours.ingredients, ours.steps, ours.description]).toEqual([theirs.name, theirs.servings, theirs.ingredients, theirs.steps, theirs.description]);
    for (const [u, q] of [["tablespoon", 2], ["gram", 800], ["eetlepel", 1], ["", 3], ["handful", 1], ["snufje", 1], ["Kilos.", 2]] as const) {
      const a = unitFromMealie(u, q);
      const b = I.unitFromMealie(u, q);
      expect(a && { u: a.u, q: a.q }).toEqual(b && { u: b.u, q: b.q });
    }
  });
});

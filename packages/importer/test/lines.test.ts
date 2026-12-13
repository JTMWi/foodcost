import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractRecipe, match, mealieSource, newName, parseLine, statedNutrition, unitFromMealie, type Named } from "../src/index.ts";

/**
 * Regression: ingredient lines, web pages and Mealie recipes must be read the
 * way they were. The recorded results (__snapshots__) were taken while the
 * importer still agreed with the app this one replaced.
 */
const FIXTURE = new URL("./fixtures/recipetineats-pancakes.html", import.meta.url);
const URL_ = "https://www.recipetineats.com/pancake-recipe/";

const LINES = [
  "2 1/2 cups all-purpose flour, sifted",
  "1½ tsp salt",
  "200g butter, softened",
  "3 large eggs",
  "1 (14 oz) can chopped tomatoes",
  "2 x 400 g tomatoes",
  "2 el olijfolie",
  "250 gram bloem",
  "2 dl melk",
  "2-3 cloves garlic, minced",
  "Salt and pepper to taste",
  "a pinch of salt",
  "100 ml (about 1/2 cup) milk",
  "1 3/4 cups cups milk",
  "4 tsp butter (, melted)",
  "½ theelepel zout",
  "1 kg aardappelen - geschild",
  "3 teentjes knoflook",
  "1 blik tomatenblokjes (400 g)",
  "2 fl oz cream",
  "1 fluid ounce rum",
  "10 mg saffron",
  "1.5 l water",
  "1,5 kg kip",
  "2 tot 3 uien",
  "een snufje peper",
  "A handful of basil leaves",
  "• 4 eggs",
  "1 bunch parsley",
  "2 sprigs thyme",
  "3/4 cup sugar",
  "2 lbs. potatoes",
  "8 oz. cheese",
  "1 tbsp. honey",
  "2 stuks paprika",
  "Olive oil, for frying",
  "1 cup and 2 tbsp flour",
  "6 slices bacon, chopped",
  "400&nbsp;g pasta",
  "1 kopje rijst",
  "5 cl gin",
  "2 to 3 tbsp lemon juice",
  "1 pkg yeast",
  "1 (about 200 g) block feta",
  "12 ounces spaghetti",
  "a dash of tabasco",
  "1 1/2 teaspoons baking powder",
  "",
  "   ",
  "of ricotta",
  "3 ½ cups stock",
  "2—3 apples",
  "100 g de boter",
  "Fresh herbs (optional)",
];

describe("reading recipes", () => {
  it("parses ingredient lines", () => {
    const page = extractRecipe(readFileSync(FIXTURE, "utf8"), URL_)!;
    expect([...LINES, ...page.ingredients.map(String)].map((line) => JSON.stringify(parseLine(line)))).toMatchSnapshot();
    expect(parseLine("2 1/2 cups all-purpose flour, sifted")).toMatchObject({
      q: 2.5,
      u: "cup",
      name: "all-purpose flour",
      note: "sifted",
    });
    expect(parseLine("2 el olijfolie")).toMatchObject({ q: 2, u: "tbsp", name: "olijfolie" });
  });

  it("matches wording against the price list", () => {
    const list = [
      "Flour",
      "Olive oil",
      "Eggs",
      "Butter, unsalted",
      "Onion",
      "Red onions",
      "Tomatoes (canned)",
      "Garlic",
      "Milk",
      "Oat milk",
      "Sea salt",
      "Salt",
    ];
    const names: Named[] = list.map((name, i) => ({ id: `i${i}`, name, kind: i % 5 === 4 ? "group" : "ingredient" }));
    const out = [
      "all-purpose flour",
      "large eggs",
      "flour",
      "saffron",
      "chopped tomatoes",
      "red onion",
      "garlic cloves",
      "milk",
      "salt",
      "unsalted butter",
      "",
      "extra virgin olive oil",
      "oats",
    ].map((q) => {
      const m = match(q, names);
      return JSON.stringify({
        q,
        type: m.type,
        pick: m.pick?.name ?? "",
        score: m.score,
        candidates: m.candidates.map((c) => [c.name, c.score]),
        newName: newName(q),
      });
    });
    expect(out).toMatchSnapshot();
  });

  it("reads a web page and the nutrition it states", () => {
    const page = extractRecipe(readFileSync(FIXTURE, "utf8"), URL_)!;
    expect([page.name, page.servings, page.steps.length, page.images.length]).toEqual(["Simple, Fluffy Pancakes", 13, 3, 2]);
    expect({
      name: page.name,
      servings: page.servings,
      ingredients: page.ingredients,
      steps: page.steps,
      images: page.images,
      description: page.description,
    }).toMatchSnapshot();
    expect(extractRecipe("<html><body>hello</body></html>", "http://x.test/")).toBeNull();
    const stated = [
      { calories: "250 kcal", sodiumContent: "400 mg", fatContent: "10 g" },
      { energy: "1000 kJ", proteinContent: "1200 mg" },
      { sodiumContent: 300 },
      {},
      null,
    ];
    expect(stated.map((n) => statedNutrition(n))).toMatchSnapshot();
  });

  it("reads Mealie recipes and units", () => {
    const r = {
      name: "Tomato soup",
      recipeServings: 4,
      description: "<p>Warm</p>",
      recipeIngredient: [
        {
          quantity: 2,
          unit: { name: "tablespoon", abbreviation: "tbsp" },
          food: { name: "olive oil" },
          note: "",
          display: "2 tbsp olive oil",
        },
        { quantity: 800, unit: { name: "gram" }, food: { name: "Tomatoes" }, note: "canned", display: "800 gram Tomatoes canned" },
        { quantity: 1, unit: null, food: { name: "onion" }, display: "1 onion" },
        { quantity: 0, unit: null, food: null, note: "salt to taste", disableAmount: true, display: "salt to taste" },
        "1 l water",
      ],
      recipeInstructions: [{ title: "Start", text: "Fry the onion." }, { text: "Add tomatoes." }],
      nutrition: { calories: "120", fatContent: "5" },
    };
    const ours = mealieSource(r);
    expect({
      name: ours.name,
      servings: ours.servings,
      ingredients: ours.ingredients,
      steps: ours.steps,
      description: ours.description,
    }).toMatchSnapshot();
    const units = (
      [
        ["tablespoon", 2],
        ["gram", 800],
        ["eetlepel", 1],
        ["", 3],
        ["handful", 1],
        ["snufje", 1],
        ["Kilos.", 2],
      ] as const
    ).map(([u, q]) => {
      const a = unitFromMealie(u, q);
      return [u, q, a && { u: a.u, q: a.q }];
    });
    expect(units).toMatchSnapshot();
  });
});

describe("words that are also names of object members", () => {
  for (const word of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    it(`reads "2 ${word}" and "${word}" as plain names`, () => {
      expect(() => parseLine(`2 ${word}`)).not.toThrow();
      expect(() => parseLine(`1 cup ${word}`)).not.toThrow();
      expect(() => parseLine(word)).not.toThrow();
      expect(parseLine(`1 cup ${word}`)).toMatchObject({ q: 1, u: "cup", name: word });
      expect(parseLine(`2 ${word}`)).toMatchObject({ q: 2, u: "each", name: word });
    });
  }
});

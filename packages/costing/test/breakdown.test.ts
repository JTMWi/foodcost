import { describe, expect, it } from "vitest";
import { partsBreakdown, recipeBreakdown, type AllergenBook, type AllergenInfo, type Recipe } from "../src/index.ts";

/** Which ingredient brings each allergen in (ADR 0028), worked by hand. */
const info = (contains: AllergenInfo["contains"], mayContain: AllergenInfo["mayContain"] = []): AllergenInfo => ({
  contains,
  mayContain,
  diet: [],
});
const things: Record<string, AllergenInfo | null> = {
  flour: info(["gluten"], ["sesame"]),
  butter: info(["milk"]),
  water: info([]),
  nuts: info([], ["nuts"]),
  mystery: null,
};
const line = (ref: string) => ({ kind: "ingredient" as const, ref, qty: 1, unit: "g" });
const recipes: Record<string, Recipe> = {
  dough: { id: "dough", servings: 1, lines: [line("flour"), line("water"), line("butter")] },
  loop: { id: "loop", servings: 1, lines: [{ kind: "recipe", recipeId: "loop", servings: 1 } as never, line("nuts")] },
  outer: { id: "outer", servings: 1, lines: [{ kind: "recipe", recipeId: "dough", servings: 1 } as never, line("mystery")] },
};
const book: AllergenBook = { allergens: (ref) => things[ref] ?? null, recipe: (id) => recipes[id] ?? null };

describe("allergen breakdown", () => {
  it("lists the ingredients behind each allergen, traces apart, and who was checked with none", () => {
    expect(recipeBreakdown(book, "dough")).toEqual({
      contains: [
        { allergen: "gluten", refs: ["flour"] },
        { allergen: "milk", refs: ["butter"] },
      ],
      mayContain: [{ allergen: "sesame", refs: ["flour"] }],
      none: ["water"],
      unknown: [],
    });
  });

  it("follows a recipe inside a recipe, and keeps what was never checked apart from what was checked with none", () => {
    const b = recipeBreakdown(book, "outer");
    expect(b.contains.map((x) => x.allergen)).toEqual(["gluten", "milk"]);
    expect(b.none).toEqual(["water"]);
    expect(b.unknown).toEqual(["mystery"]);
  });

  it("does not loop on a recipe that uses itself, and says a missing recipe is unknown", () => {
    const b = recipeBreakdown(book, "loop");
    expect(b.unknown).toEqual(["loop"]);
    expect(b.mayContain).toEqual([{ allergen: "nuts", refs: ["nuts"] }]);
    expect(recipeBreakdown(book, "nope").unknown).toEqual(["nope"]);
  });

  it("works for the parts of a dish and leaves out traces of what is contained anyway", () => {
    const b = partsBreakdown({ ...book, allergens: (ref) => (ref === "x" ? info(["sesame"]) : (things[ref] ?? null)) }, [
      { ref: "x" },
      { recipeId: "dough" },
    ]);
    expect(b.contains.map((c) => c.allergen)).toEqual(["gluten", "milk", "sesame"]);
    expect(b.mayContain).toEqual([]);
  });
});

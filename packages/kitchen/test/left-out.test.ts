import { describe, expect, it } from "vitest";
import { incompleteOf } from "../src/labels.ts";
import type { KitchenBook } from "../src/pricebook.ts";

describe("what a dish is missing", () => {
  it("is one entry per ingredient, whatever the number of lines, with both kinds of gap on it", () => {
    const names: Record<string, string> = { salt: "Salt", egg: "Egg", gin: "Ginger", r1: "Sauce" };
    const book = { name: (r: string) => names[r] ?? "", recipe: (r: string) => (r === "r1" ? {} : null) } as unknown as KitchenBook;
    const out = incompleteOf(
      book,
      ["salt", "egg"],
      [
        { ref: "salt", why: "density", via: "r1" },
        { ref: "salt", why: "density", via: "r1" },
        { ref: "gin", why: "piece" },
        { ref: "r1", why: "recipe_missing" },
      ],
    );
    expect(out).toEqual([
      { id: "salt", name: "Salt", recipe: false, allergens: true, nutrition: "density" },
      { id: "egg", name: "Egg", recipe: false, allergens: true, nutrition: null },
      { id: "gin", name: "Ginger", recipe: false, allergens: false, nutrition: "piece" },
      { id: "r1", name: "Sauce", recipe: true, allergens: false, nutrition: "recipe_missing" },
    ]);
  });
});

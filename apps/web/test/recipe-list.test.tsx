import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RecipeList } from "../src/screens/Recipes.tsx";
import { fakeServer } from "./server.ts";

/* The recipe list: cost per serving and, where a dish is just the recipe, its food cost %. */
const recipes = [
  { id: "a", name: "Pizza base", servings: 4, yield: null, photo: null, perServingCents: 30, incompleteLines: 0, foodCostPercent: 30.04 },
  { id: "b", name: "Tomato sauce", servings: 8, yield: null, photo: null, perServingCents: 12, incompleteLines: 0, foodCostPercent: null },
];

afterEach(cleanup);

describe("recipe list", () => {
  it("shows the food cost % under the cost only for a recipe that has one", async () => {
    fakeServer({ "GET /kitchen/recipes": { body: recipes } });
    render(<RecipeList currency="EUR" role="owner" go={() => {}} />);
    expect(await screen.findByText("30% food cost")).toBeTruthy();
    expect(screen.getAllByText(/food cost$/)).toHaveLength(1);
  });

  it("shows no figure to a cook, whose answer carries none", async () => {
    fakeServer({
      "GET /kitchen/recipes": { body: recipes.map(({ perServingCents: _p, incompleteLines: _i, foodCostPercent: _f, ...r }) => r) },
    });
    render(<RecipeList currency="EUR" role="cook" go={() => {}} />);
    await screen.findByText("Pizza base");
    expect(screen.queryByText(/food cost$/)).toBeNull();
  });

  it("says how many lines have no price beside the badge", async () => {
    fakeServer({ "GET /kitchen/recipes": { body: [{ ...recipes[0]!, incompleteLines: 2 }] } });
    render(<RecipeList currency="EUR" role="owner" go={() => {}} />);
    expect(await screen.findByText("Price missing")).toBeTruthy();
    expect(screen.getByText("2 lines")).toBeTruthy();
  });
});

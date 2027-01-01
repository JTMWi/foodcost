import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { rememberTemplates, standardTemplate } from "@foodcost/ui";
import { RecipeList } from "../src/screens/Recipes.tsx";
import { fakeServer } from "./server.ts";

/* The recipe list: cost per serving and, no food cost %. */
const recipes = [
  { id: "a", name: "Pizza base", servings: 4, yield: null, photo: null, perServingCents: 30, incompleteLines: 0, foodCostPercent: 30.04 },
  { id: "b", name: "Tomato sauce", servings: 8, yield: null, photo: null, perServingCents: 12, incompleteLines: 0, foodCostPercent: null },
];

afterEach(cleanup);

describe("recipe list", () => {
  it("shows the cost per serving and no food cost %", async () => {
    fakeServer({ "GET /kitchen/recipes": { body: recipes } });
    render(<RecipeList currency="EUR" role="owner" go={() => {}} />);
    await screen.findByText("Pizza base");
    expect(screen.queryByText(/food cost/)).toBeNull();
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

describe("the recipe list under the business's template", () => {
  it("draws the search box under the action menu and leaves out the cookbook row when the template took it off", async () => {
    fakeServer({
      "GET /kitchen/recipes": { body: recipes },
      "GET /kitchen/cookbooks": { body: [{ id: "cb1", name: "Winter", recipeCount: 1 }] },
    });
    const standard = standardTemplate("staff");
    rememberTemplates({
      staff: { ...standard, pages: { ...standard.pages, list: { filters: ["search"], body: ["content"], sidePanel: [], foot: [] } } },
    });
    try {
      render(<RecipeList currency="EUR" role="owner" go={() => {}} />);
      await screen.findByText("Pizza base");
      expect(screen.getByLabelText("Find a recipe").closest(".fc-arr__filters")).toBeTruthy();
      expect(screen.queryByRole("group", { name: "Cookbooks" })).toBeNull();
    } finally {
      rememberTemplates({});
    }
  });

  it("keeps its own order while the business follows the standard arrangement", async () => {
    fakeServer({ "GET /kitchen/recipes": { body: recipes } });
    render(<RecipeList currency="EUR" role="owner" go={() => {}} />);
    await screen.findByText("Pizza base");
    expect(screen.getByLabelText("Find a recipe").closest("main.fc-body")).toBeTruthy();
    expect(document.querySelector(".fc-arr__filters")).toBeNull();
  });
});

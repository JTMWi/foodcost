import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RecipeDetail } from "../src/screens/Recipes.tsx";
import { fakeServer } from "./server.ts";

/* Scaling a recipe on its page: the amounts and cost follow, per serving stays, and nothing is sent. */
const soup = {
  id: "soup",
  name: "Soup",
  servings: 4,
  yield: { qty: 1, unit: "l" },
  steps: [],
  photos: [],
  labels: {
    allergens: { contains: [], mayContain: [], notChecked: [], diet: { vegan: null, vegetarian: null } },
    incomplete: [],
    nutrition: null,
  },
  totals: { totalCents: 800, incompleteLines: 0, perServingCents: 200 },
  lines: [
    {
      id: "a",
      name: "Carrot",
      qty: 600,
      unit: "g",
      ingredientId: "c",
      groupId: null,
      subRecipeId: null,
      yieldPercent: null,
      note: null,
      costCents: 300,
    },
    {
      id: "b",
      name: "Egg",
      qty: 2,
      unit: "each",
      ingredientId: "e",
      groupId: null,
      subRecipeId: null,
      yieldPercent: null,
      note: null,
      costCents: 100,
    },
    {
      id: "c",
      name: "Stock",
      qty: 1,
      unit: "serving",
      ingredientId: null,
      groupId: null,
      subRecipeId: "stock",
      yieldPercent: null,
      note: null,
      costCents: 400,
    },
  ],
};

afterEach(cleanup);

function open() {
  const server = fakeServer({
    "GET /kitchen/recipes/soup": { body: soup },
    "GET /kitchen/recipes/soup/cost-trend": { body: { points: [] } },
  });
  render(<RecipeDetail id="soup" currency="EUR" role="owner" go={() => {}} />);
  return server;
}

describe("scaling a recipe", () => {
  it("multiplies amounts, cost and what it makes, and keeps the cost of a serving", async () => {
    const server = open();
    fireEvent.change(await screen.findByLabelText("Servings I need"), { target: { value: "10" } });
    // factor 10 / 4 = 2.5: carrot 600 g -> 1,500 g; stock 1 serving -> 2.5; carrot cost 3.00 -> 7.50; batch 8.00 -> 20.00
    expect(screen.getByText(/1,?500 g Carrot/)).toBeTruthy();
    expect(screen.getByText(/2\.5 servings Stock/)).toBeTruthy();
    expect(screen.getByText(/€7\.50/)).toBeTruthy();
    expect(screen.getByText(/€20\.00/)).toBeTruthy();
    expect(screen.getByText(/€2\.00/)).toBeTruthy();
    expect(screen.getByText(/makes 2\.5 l/i)).toBeTruthy();
    expect(server.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("rounds whole pieces to a quarter and says so", async () => {
    open();
    fireEvent.change(await screen.findByLabelText("Servings I need"), { target: { value: "6.667" } });
    // 2 eggs x (6.667 / 4) = 3.33 -> 3.25
    expect(screen.getByText(/3\.25 pc\. Egg/)).toBeTruthy();
    expect(screen.getByText(/rounded to the nearest quarter/i)).toBeTruthy();
  });

  it("refuses text and goes back to the saved amounts", async () => {
    open();
    const field = await screen.findByLabelText("Servings I need");
    fireEvent.change(field, { target: { value: "lots" } });
    expect(screen.getByText("Type a number above 0, such as 40.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "× 2" }));
    expect(screen.getByText(/1,?200 g Carrot/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the saved amounts" }));
    expect(screen.getByText(/600 g Carrot/)).toBeTruthy();
  });
});

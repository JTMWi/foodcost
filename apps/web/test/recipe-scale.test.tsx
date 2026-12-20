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
    nutrition: null,
    incomplete: [],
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

  it("starts with the servings the recipe is for, which can be cleared or changed", async () => {
    open();
    const field = (await screen.findByLabelText("Servings I need")) as HTMLInputElement;
    expect(field.value).toBe("4");
    expect(screen.getByText(/600 g Carrot/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back to the saved quantities" })).toBeNull();
    fireEvent.change(field, { target: { value: "" } });
    expect(field.value).toBe("");
    expect(screen.getByText(/600 g Carrot/)).toBeTruthy();
    expect(screen.queryByText("Type a number above 0, such as 40.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "× 3" }));
    expect(field.value).toBe("12");
    expect(screen.getByText(/1,?800 g Carrot/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the saved quantities" }));
    expect(field.value).toBe("4");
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
    fireEvent.click(screen.getByRole("button", { name: "Back to the saved quantities" }));
    expect(screen.getByText(/600 g Carrot/)).toBeTruthy();
    expect((field as HTMLInputElement).value).toBe("4");
  });

  it("has one filled button on the page, and the multipliers are small chips", async () => {
    open();
    await screen.findByRole("button", { name: "Edit recipe" });
    await screen.findByRole("button", { name: "Plan prep" });
    // The button rule: one main button per screen. The class is the look itself, so it is what is asked here.
    const filled = [...document.querySelectorAll(".fc-button:not(.fc-button--secondary)")].map((b) => b.textContent);
    expect(filled).toEqual(["Prepped"]);
    const twice = screen.getByRole("button", { name: "× 2" });
    expect(twice.className).toBe("fc-chip");
    fireEvent.click(twice);
    expect(twice.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("recording a recipe as prepped", () => {
  it("starts at the servings shown, sends the edited amount once, and says what came off", async () => {
    const server = fakeServer({
      "GET /kitchen/recipes/soup": { body: soup },
      "GET /kitchen/stock": { body: { locations: [{ id: "cooler", name: "Cooler" }] } },
      "POST /kitchen/stock/used": {
        status: 201,
        body: {
          moves: [{ name: "Carrot", locationId: "cooler", qty: 1.2, unit: "kg" }],
          short: [{ name: "Egg", qty: 4, unit: "each" }],
          skipped: [],
          problems: [],
        },
      },
    });
    render(<RecipeDetail id="soup" currency="EUR" role="cook" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Prepped" }));
    expect((screen.getByLabelText("Servings made") as HTMLInputElement).value).toBe("4");
    fireEvent.change(screen.getByLabelText("Servings made"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Record prepped" }));
    expect(await screen.findByText(/Taken off: .*Carrot.*Cooler/)).toBeTruthy();
    expect(screen.getByText(/Not enough in stock for 4 .*Egg/)).toBeTruthy();
    const sent = server.sent("/kitchen/stock/used");
    expect(sent).toHaveLength(1);
    const body = sent[0]!.body as { kind: string; recipeId: string; qty: number; eventId: string };
    expect([body.kind, body.recipeId, body.qty]).toEqual(["made", "soup", 8]);
    expect(body.eventId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("asks where it goes when the recipe is kept in stock and the site has several places", async () => {
    const server = fakeServer({
      "GET /kitchen/recipes/soup": { body: soup },
      "GET /kitchen/stock": {
        body: {
          locations: [
            { id: "cooler", name: "Cooler" },
            { id: "freezer", name: "Freezer" },
          ],
          items: [{ recipeId: "soup", total: 0, unit: "l", levels: { cooler: 0 } }],
        },
      },
      "POST /kitchen/stock/used": {
        status: 201,
        body: { moves: [], made: { name: "Soup", locationId: "freezer", qty: 1, unit: "l" }, short: [], skipped: [], problems: [] },
      },
    });
    render(<RecipeDetail id="soup" currency="EUR" role="cook" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Prepped" }));
    const place = (await screen.findByLabelText("Put it in")) as HTMLSelectElement;
    expect(place.value).toBe("cooler");
    fireEvent.change(place, { target: { value: "freezer" } });
    fireEvent.click(screen.getByRole("button", { name: "Record prepped" }));
    expect(await screen.findByText(/Put in stock: 1 l Soup \(Freezer\)/)).toBeTruthy();
    expect((server.sent("/kitchen/stock/used")[0]!.body as { locationId?: string }).locationId).toBe("freezer");
  });

  it("is not offered to someone who may not count stock", async () => {
    fakeServer({ "GET /kitchen/recipes/soup": { body: soup } });
    render(<RecipeDetail id="soup" currency="EUR" role="viewer" go={() => {}} />);
    await screen.findByText("Soup");
    expect(screen.queryByRole("button", { name: "Prepped" })).toBeNull();
  });
});

describe("a recipe with unpriced lines", () => {
  it("names each line that has no usable price and why", async () => {
    const bolognese = {
      ...soup,
      totals: { totalCents: 300, incompleteLines: 2, perServingCents: 75 },
      lines: [
        soup.lines[0],
        { ...soup.lines[1]!, id: "w", name: "Water", costCents: null, problem: "no_price" },
        { ...soup.lines[1]!, id: "x", name: "Oil", costCents: null, problem: "units_differ", priceUnit: "kg" },
      ],
    };
    fakeServer({
      "GET /kitchen/recipes/soup": { body: bolognese },
      "GET /kitchen/recipes/soup/cost-trend": { body: { points: [] } },
    });
    render(<RecipeDetail id="soup" currency="EUR" role="owner" go={() => {}} />);
    expect(await screen.findByText("Water: No price yet")).toBeTruthy();
    expect(screen.getByText(/Oil: The recipe uses .* but the price is per kg\. Add what it weighs/)).toBeTruthy();
  });
});

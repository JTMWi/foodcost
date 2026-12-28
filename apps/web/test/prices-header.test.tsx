import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IngredientViews, PriceList } from "../src/screens/Prices.tsx";
import { fakeServer } from "./server.ts";

/* Ingredients: its screens are a row of tabs that stays on all of them; the open one is marked. */
const ingredient = (id: string, name: string, priceCents: number | null) => ({
  id,
  name,
  kind: "food",
  pack: priceCents == null ? null : { qty: 1, unit: "kg", priceCents },
});

afterEach(cleanup);

describe("Ingredients tabs", () => {
  it("header holds the title, the count and the actions", async () => {
    fakeServer({
      "GET /kitchen/ingredients": { body: [ingredient("a", "Flour", 250), ingredient("b", "Salt", null)] },
      "GET /kitchen/price-alerts": { body: { ingredients: [], recipes: [], menuItems: [] } },
    });
    const go = vi.fn();
    const { container } = render(<PriceList currency="EUR" role="owner" go={go} />);
    await screen.findByText("Flour");
    const header = container.querySelector("header")!;
    expect(within(header).getByRole("heading", { name: "Ingredients" })).toBeTruthy();
    expect(within(header).getByText("2 ingredients, 1 without a price")).toBeTruthy();
    // Like Recipes: the actions are buttons in the band, the main one filled.
    expect(screen.getByRole("button", { name: "Add an ingredient" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add several" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import an invoice" })).toBeTruthy();
    // Nothing is left under the list.
    expect(container.querySelector(".fc-actions")).toBeNull();
  });

  it("has a tab for each screen, marks the open one, and leaves out what a role may not use", () => {
    const { rerender } = render(<IngredientViews role="owner" id="several" />);
    const nav = screen.getByRole("navigation", { name: "Ingredient screens" });
    const names = within(nav)
      .getAllByRole("link")
      .map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")]);
    expect(names).toEqual([
      ["All ingredients", "#prices", "page"],
      ["Look-alikes", "#prices/similar", null],
      ["View price changes", "#prices/changes", null],
      ["Supplier price changes", "#prices/supplier-prices", null],
    ]);
    // An ingredient's own page is part of the list.
    rerender(<IngredientViews role="owner" id="abc" />);
    expect(screen.getByRole("link", { name: "All ingredients" }).getAttribute("aria-current")).toBe("page");
    // A cook has the list only, so there is no row.
    rerender(<IngredientViews role="cook" id={undefined} />);
    expect(screen.queryByRole("navigation", { name: "Ingredient screens" })).toBeNull();
  });

  it("list shows a cook no prices", async () => {
    fakeServer({ "GET /kitchen/ingredients": { body: [ingredient("a", "Flour", null)] } });
    render(<PriceList currency="EUR" role="cook" go={vi.fn()} />);
    await screen.findByText("Flour");
    // A cook gets no prices from the server: the list shows the names, and nothing reads as a missing price.
    expect(screen.getByText("1 ingredient", { exact: true })).toBeTruthy();
    expect(screen.queryByText("No price yet")).toBeNull();
    expect(screen.queryByText(/No price \(/)).toBeNull();
  });
});

describe("Prices list gaps", () => {
  it("marks ingredients without nutrition or checked allergens and filters by them", async () => {
    const full = {
      ...ingredient("a", "Flour", 250),
      nutrition: { energyKcal: 340 },
      allergens: { contains: [], mayContain: [], diet: [] },
      allergenCheck: {},
    };
    const bare = { ...ingredient("b", "Salt", 100), nutrition: null, allergens: null, allergenCheck: {} };
    fakeServer({
      "GET /kitchen/ingredients": { body: [full, bare] },
      "GET /kitchen/price-alerts": { body: { ingredients: [], recipes: [], menuItems: [] } },
    });
    render(<PriceList currency="EUR" role="owner" go={vi.fn()} />);
    await screen.findByText("Flour");
    expect(screen.getAllByRole("img", { name: "Nutrition information missing" })).toHaveLength(1);
    expect(screen.getAllByRole("img", { name: "Allergens not checked" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "No nutrition (1)" }));
    expect(screen.queryByText("Flour")).toBeNull();
    expect(screen.getByText("Salt")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allergens not checked (1)" }));
    expect(screen.getByText("Salt")).toBeTruthy();
  });
});

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IngredientTabs, PriceList } from "../src/screens/Prices.tsx";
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
  it("header holds the title and the count only", async () => {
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
    // The buttons are gone from the header: the screens of Ingredients are a row of tabs that App draws on all of them.
    expect(header.nextElementSibling?.className).not.toBe("fc-header__tools");
    expect(screen.queryByRole("button", { name: "Add an ingredient" })).toBeNull();
    // Nothing is left under the list.
    expect(container.querySelector(".fc-actions")).toBeNull();
  });

  it("has a tab for each screen, marks the open one, and leaves out what a role may not use", () => {
    const { rerender } = render(<IngredientTabs role="owner" id="several" />);
    const nav = screen.getByRole("navigation", { name: "Ingredient screens" });
    const names = within(nav)
      .getAllByRole("link")
      .map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")]);
    expect(names).toEqual([
      ["All ingredients", "#prices", null],
      ["Add an ingredient", "#prices/new", null],
      ["Add several", "#prices/several", "page"],
      ["Import an invoice", "#prices/invoices", null],
      ["Look-alikes", "#prices/similar", null],
      ["View price changes", "#prices/changes", null],
      ["Supplier price changes", "#prices/supplier-prices", null],
    ]);
    // An ingredient's own page is part of the list.
    rerender(<IngredientTabs role="owner" id="abc" />);
    expect(screen.getByRole("link", { name: "All ingredients" }).getAttribute("aria-current")).toBe("page");
    // A cook has the list only, so there is no row.
    rerender(<IngredientTabs role="cook" id={undefined} />);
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

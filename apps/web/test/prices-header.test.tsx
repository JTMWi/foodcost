import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PriceList } from "../src/screens/Prices.tsx";
import { fakeServer } from "./server.ts";

/* Prices tab: the buttons sit in a bar right under the header (it stays in view while the list scrolls), not at the bottom of a long list. */
const ingredient = (id: string, name: string, priceCents: number | null) => ({
  id,
  name,
  kind: "food",
  pack: priceCents == null ? null : { qty: 1, unit: "kg", priceCents },
});

afterEach(cleanup);

describe("Prices buttons", () => {
  it("are under the header with the title and the count, and still go where they did", async () => {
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
    const bar = header.nextElementSibling as HTMLElement;
    expect(bar.className).toBe("fc-header__tools");
    for (const [name, path] of [
      ["Add an ingredient", "prices/new"],
      ["Import an invoice", "prices/invoices"],
      ["Vendors", "prices/vendors"],
      ["View price changes", "prices/changes"],
      ["Supplier price changes", "prices/supplier-prices"],
    ] as const) {
      fireEvent.click(within(bar).getByRole("button", { name }));
      expect(go).toHaveBeenLastCalledWith(path);
    }
    // Nothing is left under the list.
    expect(container.querySelector(".fc-actions")).toBeNull();
  });

  it("leaves out what a cook may not use", async () => {
    fakeServer({ "GET /kitchen/ingredients": { body: [ingredient("a", "Flour", null)] } });
    const { container } = render(<PriceList currency="EUR" role="cook" go={vi.fn()} />);
    await screen.findByText("Flour");
    const bar = container.querySelector("header")!.nextElementSibling as HTMLElement;
    expect(within(bar).getByRole("button", { name: "Vendors" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add an ingredient" })).toBeNull();
    expect(screen.queryByRole("button", { name: "View price changes" })).toBeNull();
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

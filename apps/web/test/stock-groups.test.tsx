import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StockCount } from "../src/screens/Stock.tsx";
import { fakeServer } from "./server.ts";

/* Stock tab: "Food" and "Non-food" are two groups of the same list. */
const item = (id: string, name: string, supply: boolean) => ({
  id,
  ingredientId: `ing-${id}`,
  name,
  unit: "each",
  minQty: null,
  parQty: null,
  step: 1,
  packName: null,
  packSize: null,
  supply,
  levels: { shelf: 4 },
  total: 4,
  low: false,
});
const view = (items: ReturnType<typeof item>[]) => ({
  site: { id: "s1", name: "Main" },
  locations: [{ id: "shelf", name: "Shelf" }],
  items,
});
const chips = () => screen.queryByRole("group", { name: "Kind of items" });

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("food and non-food on the Stock tab", () => {
  it("shows one group at a time and keeps the choice on this phone", async () => {
    fakeServer({
      "GET /kitchen/apps": { body: { inventory: false } },
      "GET /kitchen/stock": { body: view([item("flour", "Flour", false), item("soap", "Dish soap", true)]) },
    });
    render(<StockCount role="cook" go={vi.fn()} />);
    await screen.findByText("Flour");
    expect(screen.getByText("Dish soap")).toBeTruthy();

    fireEvent.click(within(chips()!).getByRole("button", { name: "Non-food" }));
    expect(screen.queryByText("Flour")).toBeNull();
    expect(screen.getByText("Dish soap")).toBeTruthy();
    expect(localStorage.getItem("foodcost.stock.stockGroup")).toBe("nonfood");

    fireEvent.click(within(chips()!).getByRole("button", { name: "Food" }));
    expect(screen.getByText("Flour")).toBeTruthy();
    expect(screen.queryByText("Dish soap")).toBeNull();
  });

  it("offers no choice when there is only one kind of item", async () => {
    fakeServer({
      "GET /kitchen/apps": { body: { inventory: false } },
      "GET /kitchen/stock": { body: view([item("flour", "Flour", false)]) },
    });
    render(<StockCount role="cook" go={vi.fn()} />);
    await screen.findByText("Flour");
    expect(chips()).toBeNull();
  });
});

describe("the button to the Stock app", () => {
  it("says Take stock and goes to /inventory/ while the app is on", async () => {
    fakeServer({
      "GET /kitchen/apps": { body: { inventory: true } },
      "GET /kitchen/stock": { body: view([item("flour", "Flour", false)]) },
    });
    render(<StockCount role="cook" go={vi.fn()} />);
    await screen.findByText("Flour");
    const link = await screen.findByRole("link", { name: "Take stock" });
    expect(link.getAttribute("href")).toBe("/inventory/");
  });
});

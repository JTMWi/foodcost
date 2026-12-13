import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StockItem, StockView } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/* Stock is shown as two groups: "Stock (food)" and "Inventory (non-food)", chosen with chips on the same screens. */
const company = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
const item = (id: string, name: string, supply: boolean): StockItem => ({
  id,
  ingredientId: `ing-${id}`,
  name,
  unit: "each",
  minQty: 10,
  parQty: null,
  step: 1,
  packName: null,
  packSize: null,
  supply,
  levels: { shelf: 2 },
  total: 2,
  low: true,
  countedAt: null,
});
const stock: StockView = {
  site: { id: "s1", name: "Main" },
  locations: [{ id: "shelf", name: "Shelf" }],
  items: [item("flour", "Flour", false), item("soap", "Dish soap", true), item("cups", "Takeaway cups", true)],
};

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(screenName: "Items" | "Orders") {
  const offline = await import("../src/offline.ts");
  offline.setCompany(company.id);
  if (screenName === "Items") {
    const { Items } = await import("../src/screens/Items.tsx");
    render(<Items company={company} go={vi.fn()} />);
  } else {
    const { Orders } = await import("../src/screens/Orders.tsx");
    render(<Orders company={company} go={vi.fn()} />);
  }
}
const chip = (name: string) => within(screen.getByRole("group", { name: "Kind of items" })).getByRole("button", { name });

describe("stock and inventory groups", () => {
  it("shows food or non-food items on their own, and remembers the choice on this phone", async () => {
    fakeServer({ "GET /kitchen/stock": { body: stock } });
    await open("Items");
    await screen.findByText("Flour");
    expect(screen.getByText("Dish soap")).toBeTruthy();
    expect(screen.getByText("Dish soap").closest("a,button")?.textContent).toMatch(/non-food/);

    fireEvent.click(chip("Inventory (non-food)"));
    expect(screen.queryByText("Flour")).toBeNull();
    expect(screen.getByText("Dish soap")).toBeTruthy();
    expect(screen.getByText("Takeaway cups")).toBeTruthy();

    fireEvent.click(chip("Stock (food)"));
    expect(screen.getByText("Flour")).toBeTruthy();
    expect(screen.queryByText("Dish soap")).toBeNull();
    expect(chip("Stock (food)").getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("foodcost.inventory.stockGroup")).toBe("food");

    fireEvent.click(chip("Everything"));
    expect(screen.getByText("Flour")).toBeTruthy();
    expect(screen.getByText("Dish soap")).toBeTruthy();
  });

  it("asks the server for the chosen group when working out what to order", async () => {
    localStorage.setItem("foodcost.inventory.stockGroup", "nonfood");
    const server = fakeServer({
      "GET /kitchen/stock/orders": { body: [] },
      "GET /kitchen/stock/orders/suggestions": { body: [] },
    });
    await open("Orders");
    await screen.findByText(/Nothing/);
    expect(server.calls.map((c) => c.path)).toContain("/kitchen/stock/orders/suggestions?group=nonfood");

    fireEvent.click(chip("Stock (food)"));
    await vi.waitFor(() => expect(server.calls.map((c) => c.path)).toContain("/kitchen/stock/orders/suggestions?group=food"));
    fireEvent.click(chip("Everything"));
    await vi.waitFor(() => expect(server.calls.map((c) => c.path)).toContain("/kitchen/stock/orders/suggestions"));
  });
});

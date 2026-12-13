import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Suggestion } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/* A suggested line says why it is there: low stock, planned production or both; plans are listed under it; a filter picks one kind. */
const company = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
const pick = { packs: 1, packQty: 1, packUnit: "kg", packLabel: "1 kg", packPriceCents: 100 };
const base = {
  sku: null,
  unit: "g",
  onOrder: 0,
  minQty: 2000,
  parQty: 5000,
  packs: 1,
  packQty: 1,
  packUnit: "kg",
  packLabel: "1 kg",
  over: 0,
  neededBy: null,
  orderBy: null,
  late: false,
};
const list: Suggestion[] = [
  {
    vendorId: "v1",
    vendorName: "Mill Co",
    leadTimeDays: 2,
    lines: [
      {
        ...base,
        ingredientId: "f",
        itemId: "i1",
        name: "Flour",
        total: 1500,
        need: 5500,
        picks: [pick],
        kind: "both",
        lowQty: 3500,
        productionQty: 2000,
        neededBy: "2026-12-13",
        orderBy: "2026-12-11",
        late: true,
        plans: [
          { id: "p1", recipeId: "r", recipeName: "Pasta", day: "2026-12-13", servings: 4, qty: 400, overdue: true },
          { id: "p2", recipeId: "r", recipeName: "Pasta", day: "2026-12-16", servings: 12, qty: 1600, overdue: false },
        ],
      },
      {
        ...base,
        ingredientId: "s",
        itemId: "i2",
        name: "Salt",
        total: 50,
        need: 150,
        picks: [pick],
        kind: "low_stock",
        lowQty: 150,
        productionQty: 0,
        plans: [],
      },
      {
        ...base,
        ingredientId: "b",
        itemId: "i3",
        name: "Butter",
        total: 150,
        minQty: null,
        parQty: null,
        need: 50,
        picks: [pick],
        kind: "production",
        lowQty: 0,
        productionQty: 50,
        neededBy: "2026-12-16",
        orderBy: "2026-12-14",
        plans: [{ id: "p3", recipeId: "r", recipeName: "Pasta", day: "2026-12-16", servings: 8, qty: 200, overdue: false }],
      },
    ],
  },
];

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("order suggestions by reason", () => {
  it("names the reason of each line, lists the plans under it, and filters by reason", async () => {
    fakeServer({
      "GET /kitchen/stock/orders": { body: [] },
      "GET /kitchen/stock/orders/suggestions": { body: list },
    });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { Orders } = await import("../src/screens/Orders.tsx");
    render(<Orders company={company} go={vi.fn()} />);
    await screen.findByText("Flour");
    // Each line carries its reason in words.
    expect(screen.getByText("Low stock and production")).toBeTruthy();
    expect(screen.getByText("Planned production")).toBeTruthy();
    // ("Low stock" is also the name of a filter, so one tag and one chip.)
    expect(screen.getAllByText("Low stock")).toHaveLength(2);
    // The plans that take an ingredient are listed, an overdue one marked.
    expect(screen.getByText(/Pasta × 4, .* \(overdue\): 400 g/)).toBeTruthy();
    expect(screen.getByText(/Pasta × 12, .*: 1,?600 g/)).toBeTruthy();
    // A line says by when to order when the supplier's lead time is known, and when that day has already gone by.
    expect(screen.getAllByText(/Should have been ordered by .*: order now, it will come late/)).toHaveLength(1);
    expect(screen.getAllByText(/Order by .* to have it in time/)).toHaveLength(1);
    // A line with no minimum says what the plans need instead of an empty "up to".
    expect(screen.getByText(/150 g here; plans need 200 g/)).toBeTruthy();

    const chips = screen.getByRole("group", { name: "Why it is on the list" });
    fireEvent.click(within(chips).getByRole("button", { name: "For production" }));
    expect(screen.queryByText("Salt")).toBeNull();
    expect(screen.getByText("Flour")).toBeTruthy();
    expect(screen.getByText("Butter")).toBeTruthy();
    fireEvent.click(within(chips).getByRole("button", { name: "Low stock" }));
    expect(screen.queryByText("Butter")).toBeNull();
    expect(screen.getByText("Salt")).toBeTruthy();
    // A line that is both shows under either filter.
    expect(screen.getByText("Flour")).toBeTruthy();
  });

  it("lists what plans take that is not tracked here and what is kept ready but short, and marks a draft whose plans changed", async () => {
    const draft = {
      id: "o1",
      siteId: "s",
      vendorId: "v1",
      vendorName: "Mill Co",
      status: "draft",
      note: null,
      sentVia: null,
      createdAt: 1,
      orderedAt: null,
      closedAt: null,
      lines: [],
      plansChanged: true,
    };
    const plan = { id: "p", recipeName: "Pizza", day: "2026-12-15", servings: 8, overdue: false };
    fakeServer({
      "GET /kitchen/stock/orders": { body: [draft] },
      "GET /kitchen/stock/orders/suggestions": { body: [] },
      "GET /kitchen/stock/orders/plan-notes": {
        body: {
          notCounted: [{ ingredientId: "salt", name: "Salt", vendorName: null, amounts: [{ qty: 40, unit: "g" }], plans: [plan] }],
          prepShort: [{ ingredientId: "dough", name: "Dough", unit: "kg", have: 1, need: 2, short: 1, plans: [plan] }],
        },
      },
    });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { Orders } = await import("../src/screens/Orders.tsx");
    render(<Orders company={company} go={vi.fn()} />);
    expect(await screen.findByText("Not counted here")).toBeTruthy();
    expect(screen.getByText(/40 g/)).toBeTruthy();
    expect(screen.getByText("Kept ready, and short")).toBeTruthy();
    expect(screen.getByText(/1 kg here, plans need 2 kg: make 1 kg more/)).toBeTruthy();
    expect(screen.getByText(/Plans changed since/)).toBeTruthy();
    // Only for production: a low stock filter leaves them out.
    fireEvent.click(within(screen.getByRole("group", { name: "Why it is on the list" })).getByRole("button", { name: "Low stock" }));
    expect(screen.queryByText("Not counted here")).toBeNull();
  });
});

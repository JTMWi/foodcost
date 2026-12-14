import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Suggestion } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/* An ingredient sold in several pack sizes is suggested as a combination of packs, and the order gets one line per pack size. */
const company = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
const flour: Suggestion = {
  vendorId: "v1",
  vendorName: "Mill Co",
  leadTimeDays: null,
  totalCents: 620,
  lines: [
    {
      ingredientId: "flour",
      itemId: "i1",
      name: "Flour",
      sku: null,
      unit: "kg",
      total: 4,
      onOrder: 0,
      minQty: 10,
      parQty: 10,
      need: 6,
      // The first pick, as before.
      packs: 1,
      packQty: 5,
      packUnit: "kg",
      packLabel: "5 kg",
      packPriceCents: 500,
      picks: [
        { packs: 1, packQty: 5, packUnit: "kg", packLabel: "5 kg", packPriceCents: 500 },
        { packs: 1, packQty: 1, packUnit: "kg", packLabel: "1 kg", packPriceCents: 120 },
      ],
      over: 0,
      kind: "low_stock",
      lowQty: 6,
      productionQty: 0,
      plans: [],
      neededBy: null,
      orderBy: null,
      late: false,
    },
  ],
};

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("order suggestions with several pack sizes", () => {
  it("shows the packs together with their price and sends one order line per size", async () => {
    const server = fakeServer({
      "GET /kitchen/stock/orders": { body: [] },
      "GET /kitchen/stock/orders/suggestions": { body: [flour] },
      "POST /kitchen/stock/orders": { status: 201, body: { id: "o1" } },
    });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { Orders } = await import("../src/screens/Orders.tsx");
    const go = vi.fn();
    render(<Orders company={company} go={go} />);
    await screen.findByText("Flour");
    // 1 × 5 kg and 1 kg: the 1 kg pack is a single bag, so it is shown without "1 ×".
    expect(screen.getByText(/1 × 5 kg \+ 1 kg/)).toBeTruthy();
    // €5.00 + €1.20, on the line and as the supplier's total.
    expect(screen.getAllByText(/6[.,]20/)).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /Make an order for Mill Co/ }));
    await vi.waitFor(() => expect(server.sent("/kitchen/stock/orders").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/stock/orders").find((c) => c.method === "POST")!.body).toEqual({
      vendorId: "v1",
      lines: [
        { ingredientId: "flour", packs: 1, packQty: 5, packUnit: "kg" },
        { ingredientId: "flour", packs: 1, packQty: 1, packUnit: "kg" },
      ],
    });
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith("order/o1"));
  });
});

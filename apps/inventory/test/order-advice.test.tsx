import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Order, OrderAdvice } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/* Supplier statistics, phase 3: a draft says how far it is from the supplier's amounts, and offers what could be added. */
const company = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
// One pack of butter at 40.00: 10.00 under the minimum of 50.00 and 110.00 from free delivery at 150.00.
const advice: OrderAdvice = {
  totalCents: 4000,
  conditions: {
    minOrderCents: 5000,
    deliveryCostCents: 1500,
    freeDeliveryCents: 15000,
    deliveryDays: ["tue", "fri"],
    orderDeadline: "the day before, 14:00",
    paymentDays: 30,
  },
  underMinimumCents: 1000,
  toFreeDeliveryCents: 11000,
  topUps: [
    { ingredientId: "salt", name: "Salt", packQty: 1, packUnit: "kg", packPriceCents: 100, reason: "low", shelfLifeDays: 1800 },
    { ingredientId: "rice", name: "Rice", packQty: 5, packUnit: "kg", packPriceCents: 900, reason: "keeps", shelfLifeDays: 720 },
  ],
};
const order: Order = {
  id: "o1",
  siteId: "s1",
  siteName: "Main",
  vendorId: "v1",
  vendorName: "Metro",
  status: "draft",
  note: null,
  sentVia: null,
  createdAt: 1,
  orderedAt: null,
  closedAt: null,
  lines: [
    {
      id: "l1",
      ingredientId: "butter",
      name: "Butter",
      sku: null,
      packs: 1,
      packQty: 1,
      packUnit: "kg",
      receivedPacks: 0,
      packPriceCents: 4000,
    },
  ],
  totalCents: 4000,
  advice,
};

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a draft order and the supplier's delivery conditions", () => {
  it("warns without blocking, and adds one pack of a suggestion only when it is tapped", async () => {
    const server = fakeServer({
      "GET /kitchen/stock/orders/o1": { body: order },
      "GET /kitchen/stock": { body: { site: { name: "Main" } } },
      "PUT /kitchen/stock/orders/o1": { body: { ...order, advice: { ...advice, underMinimumCents: null, topUps: [] } } },
    });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { OrderDetail } = await import("../src/screens/Orders.tsx");
    render(<OrderDetail id="o1" company={company} go={vi.fn()} />);
    const box = await screen.findByRole("region", { name: "Delivery conditions" });
    expect(within(box).getByText("Delivers on Tuesday, Friday · Order by: the day before, 14:00")).toBeTruthy();
    expect(
      within(box).getByText(/This order is €\s?10\.00 under the minimum order of €\s?50\.00 at Metro\. You can still send it\./),
    ).toBeTruthy();
    expect(within(box).getByText(/€\s?110\.00 more and delivery is free \(from €\s?150\.00\)\. Now it costs €\s?15\.00\./)).toBeTruthy();
    // No deadline in numbers: nothing is said about when to send.
    expect(within(box).queryByText(/Send this order/)).toBeNull();
    expect(within(box).getByText(/Running low · 1 kg for €\s?1\.00/)).toBeTruthy();
    expect(within(box).getByText(/Keeps 720 days · 5 kg for €\s?9\.00/)).toBeTruthy();
    // The order can still be marked as ordered: the warning blocks nothing.
    expect((screen.getByRole("button", { name: /ordered/i }) as HTMLButtonElement).disabled).toBe(false);
    expect(server.sent("/kitchen/stock/orders/o1").filter((c) => c.method === "PUT")).toEqual([]);
    fireEvent.click(within(box).getByRole("button", { name: "Add 1 pack of Rice" }));
    expect(await screen.findByText("One pack of Rice added.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/orders/o1").find((c) => c.method === "PUT")!.body).toEqual({
      note: "",
      lines: [
        { ingredientId: "butter", packs: 1, packQty: 1, packUnit: "kg" },
        { ingredientId: "rice", packs: 1, packQty: 5, packUnit: "kg" },
      ],
    });
    // The answer has no minimum warning left.
    expect(screen.queryByText(/under the minimum order/)).toBeNull();
  });

  it("asks to save first when the amounts on the screen were changed", async () => {
    fakeServer({ "GET /kitchen/stock/orders/o1": { body: order }, "GET /kitchen/stock": { body: { site: { name: "Main" } } } });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { OrderDetail } = await import("../src/screens/Orders.tsx");
    render(<OrderDetail id="o1" company={company} go={vi.fn()} />);
    await screen.findByRole("region", { name: "Delivery conditions" });
    fireEvent.change(screen.getByLabelText(/note for the supplier/i), { target: { value: "Before 10" } });
    expect(screen.getByText("Save the changes to see how far this order is from the supplier's amounts.")).toBeTruthy();
    expect(screen.queryByText(/under the minimum order/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add 1 pack of Rice" })).toBeNull();
  });

  it("says by when to send the order once the supplier's deadline is in numbers", async () => {
    const deadline = { at: 1, orderDay: "2026-12-17", time: "14:00", deliveryDay: "2026-12-18", today: false };
    fakeServer({
      "GET /kitchen/stock/orders/o1": { body: { ...order, advice: { ...advice, deadline } } },
      "GET /kitchen/stock": { body: { site: { name: "Main" } } },
    });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { OrderDetail } = await import("../src/screens/Orders.tsx");
    render(<OrderDetail id="o1" company={company} go={vi.fn()} />);
    const box = await screen.findByRole("region", { name: "Delivery conditions" });
    expect(within(box).getByText(/Send this order by Thursday.*17.*, before 14:00, to have it delivered on Friday.*18/)).toBeTruthy();
    // The deadline in words gives way to the worked-out one.
    expect(within(box).queryByText(/Order by: the day before/)).toBeNull();
  });
});

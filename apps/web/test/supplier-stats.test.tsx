import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SupplierStats } from "../src/screens/SupplierStats.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* Supplier statistics, phase 1: price changes per supplier, as the server worked them out. */
const item = (id: string, name: string, percent: number, from: number, to: number, changes: number) => ({
  ingredientId: id,
  name,
  percent,
  from: { cents: from, per: "kg" },
  to: { cents: to, per: "kg" },
  changes,
  lastChange: null,
});
const metro = {
  vendorId: "m",
  name: "Metro",
  products: 2,
  up: 1,
  down: 0,
  same: 1,
  averagePercent: 5.5556, // (11.1111 + 0) / 2
  changes: 1,
  items: [item("b", "Butter", 11.1111, 900, 1000, 1), item("f", "Flour", 0, 100, 100, 0)],
};
const none = {
  vendorId: null,
  name: "",
  products: 1,
  up: 0,
  down: 1,
  same: 0,
  averagePercent: -16.6667,
  changes: 1,
  items: [item("e", "Eggs", -16.6667, 30, 25, 1)],
};

describe("supplier price changes", () => {
  it("shows each supplier's average with what it stands on, and its products on request", async () => {
    const server = fakeServer({
      "GET /kitchen/reports/suppliers/prices": (call) =>
        call.path.endsWith("period=year")
          ? { body: { period: "year", suppliers: [metro], previous: { suppliers: [{ ...metro, averagePercent: 2 }] } } }
          : { body: { period: "30", suppliers: [metro, none], previous: null } },
    });
    const go = vi.fn();
    const { container } = render(<SupplierStats currency="EUR" role="owner" go={go} />);
    const m = await screen.findByRole("region", { name: "Metro" });
    expect(within(m).getByText("+5.6% on average")).toBeTruthy();
    expect(within(m).getByText(/2 products: 1 up, 0 down, 1 unchanged\. Worked out from 1 price change\./)).toBeTruthy();
    expect(within(m).getByText("+11.1%")).toBeTruthy();
    expect(within(m).getByText(/9\.00.*→.*10\.00.*per kg/)).toBeTruthy();
    expect(within(m).getByText(/1\.00.*per kg, unchanged/)).toBeTruthy();
    const n = screen.getByRole("region", { name: "No supplier" });
    expect(within(n).getByText("-16.7% on average")).toBeTruthy();
    // The biggest average fills half the bar; Metro's is a third of it: 5.5556 / 16.6667 * 50.
    const bars = [...container.querySelectorAll(".fc-changebar")];
    expect(bars[0]!.querySelector(".fc-changebar__up")!.getAttribute("width")).toBe(String((5.5556 / 16.6667) * 50));
    expect(bars[1]!.querySelector(".fc-changebar__down")!.getAttribute("width")).toBe("50");
    // A product opens in the price list, the download asks for the same period.
    fireEvent.click(within(m).getByRole("link", { name: /Butter/ }));
    expect(go).toHaveBeenLastCalledWith("prices/b");
    expect(screen.getByRole("link", { name: /Download/ }).getAttribute("href")).toMatch(
      /^\/api\/kitchen\/reports\/suppliers\/prices\?period=30&format=csv/,
    );
    // This year, with last year beside it.
    fireEvent.click(screen.getByRole("button", { name: "This year" }));
    expect(await screen.findByText(/Last year: \+2%/)).toBeTruthy();
    expect(server.calls.map((c) => c.path)).toContain("/kitchen/reports/suppliers/prices?period=year");
  });

  it("shows what was bought, the weighted change and how orders came in, and lists who else was bought from", async () => {
    fakeServer({
      "GET /kitchen/reports/suppliers/prices": { body: { period: "30", suppliers: [metro], previous: null } },
      "GET /kitchen/reports/suppliers/overview": {
        body: {
          period: "30",
          suppliers: [
            {
              vendorId: "m",
              name: "Metro",
              spend: { invoices: 2, goodsCents: 40000, chargesCents: 1500 },
              weighted: { percent: 2.7778, coveredCents: 40000 },
              averagePercent: 5.5556,
              reliability: { orders: 1, lines: 2, linesShort: 1, fillPercent: 86.7, averageDays: 2 },
            },
            {
              vendorId: null,
              name: "Market stall",
              spend: { invoices: 1, goodsCents: 1250, chargesCents: 0 },
              weighted: null,
              averagePercent: null,
              reliability: null,
            },
          ],
        },
      },
    });
    render(<SupplierStats currency="EUR" role="viewer" go={() => {}} />);
    const m = await screen.findByRole("region", { name: "Metro" });
    expect(await within(m).findByText(/Bought: €\s?400\.00 on 2 invoices\. Delivery and other charges: €\s?15\.00\./)).toBeTruthy();
    expect(within(m).getByText(/Weighted by what you bought: \+2\.8% \(over €\s?400\.00 of it\)\./)).toBeTruthy();
    expect(
      within(m).getByText("1 order received. 86.7% of the packs came in. 1 line came short. 2 days from order to delivery on average."),
    ).toBeTruthy();
    const stall = screen.getByRole("region", { name: "Market stall" });
    expect(within(stall).getByText(/Bought: €\s?12\.50 on 1 invoice\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download what was bought and delivered (CSV)" }).getAttribute("href")).toMatch(
      /^\/api\/kitchen\/reports\/suppliers\/overview\?period=30&format=csv/,
    );
  });

  it("says what to do when no price is known yet", async () => {
    fakeServer({ "GET /kitchen/reports/suppliers/prices": { body: { period: "30", suppliers: [], previous: null } } });
    render(<SupplierStats currency="EUR" role="viewer" go={() => {}} />);
    expect(await screen.findByText(/No ingredient has a price yet/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Download/ })).toBeNull();
  });
});

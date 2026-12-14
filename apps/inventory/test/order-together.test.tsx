import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Order } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/* One order to a supplier for several sites: a draft offers the other sites' drafts, and joined orders are shared and marked as one. */
const company = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
const line = (id: string, packs: number) => ({
  id,
  ingredientId: "milk",
  name: "Oat milk",
  sku: "OM-6",
  packs,
  packQty: 6,
  packUnit: "l",
  receivedPacks: 0,
});
const order = (id: string, siteId: string, siteName: string, packs: number): Order & { siteName: string } => ({
  id,
  siteId,
  siteName,
  vendorId: "v1",
  vendorName: "Dairy Co",
  status: "draft",
  note: null,
  sentVia: null,
  createdAt: 1,
  orderedAt: null,
  closedAt: null,
  lines: [line(`${id}-1`, packs)],
});

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("an order that goes out with other sites' orders", () => {
  it("offers the other site's draft, joins it, and then marks all sites as ordered", async () => {
    const main = order("o1", "s1", "Main", 2);
    const branch = order("o2", "s2", "Branch", 3);
    let now: Order = { ...main, canJoin: [{ id: "o2", siteId: "s2", siteName: "Branch", lines: 1 }] };
    const server = fakeServer({
      "GET /kitchen/stock/orders/o1": () => ({ body: now }),
      "GET /kitchen/stock": { body: { site: { name: "Main" } } },
      "POST /kitchen/stock/orders/o1/join": () => {
        now = { ...main, together: [branch] };
        return { body: now };
      },
      "POST /kitchen/stock/orders/o1/ordered": () => {
        now = { ...main, status: "ordered", together: [{ ...branch, status: "ordered" }] };
        return { body: now };
      },
    });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { OrderDetail } = await import("../src/screens/Orders.tsx");
    render(<OrderDetail id="o1" company={company} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send together with the order for Branch (1 line)" }));
    expect(await screen.findByText("The order for Branch now goes out with this one.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/orders/o1/join")[0]!.body).toEqual({ orderId: "o2" });
    expect(screen.getByText(/^This goes to the supplier as one order with: Branch \(1 line\)\./)).toBeTruthy();
    // The file for the supplier is the one with every site in it.
    const csv = screen.getByRole("link", { name: "Download all sites (CSV)" }) as HTMLAnchorElement;
    expect(csv.getAttribute("href")).toContain("together=1");
    expect(screen.getByRole("button", { name: "Send this site's order on its own" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "It's sent: mark all sites as ordered" }));
    expect(await screen.findByText("Marked as sent for every site. Each site ticks it off when its delivery comes.")).toBeTruthy();
    expect(screen.getByText(/^This went to the supplier as one order with: Branch \(1 line\)\./)).toBeTruthy();
  });

  it("lets a business with several sites choose which site the lists and a new order are for", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": {
        body: [
          { id: "s1", name: "Main" },
          { id: "s2", name: "Branch" },
        ],
      },
      "GET /kitchen/stock/orders": { body: [] },
      "GET /kitchen/stock/orders/suggestions": { body: [] },
      "GET /kitchen/stock/orders/plan-notes": { body: { notCounted: [], prepShort: [] } },
    });
    const offline = await import("../src/offline.ts");
    offline.setCompany(company.id);
    const { Orders } = await import("../src/screens/Orders.tsx");
    render(<Orders company={company} go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Site"), { target: { value: "s2" } });
    await vi.waitFor(() => expect(server.calls.some((c) => c.path === "/kitchen/stock/orders?site=s2")).toBe(true));
    expect(server.calls.some((c) => c.path === "/kitchen/stock/orders/suggestions?site=s2")).toBe(true);
  });
});

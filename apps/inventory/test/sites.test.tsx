import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StockItem, StocktakeView, StockView } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/* A business with two sites: the stock app counts, moves and starts a stocktake for the site chosen, not always the first. */
const company = { id: "co2", name: "Bistro", role: "cook", currency: "EUR" };
const sites = [
  { id: "s1", name: "Main" },
  { id: "s2", name: "Annex" },
];
const item = (id: string, name: string, levels: Record<string, number>): StockItem => ({
  id,
  ingredientId: `ing-${id}`,
  name,
  unit: "kg",
  minQty: null,
  parQty: null,
  step: 1,
  packName: null,
  packSize: null,
  supply: false,
  levels,
  total: 0,
  low: false,
  countedAt: null,
});
const main: StockView = { site: sites[0]!, locations: [{ id: "l1", name: "Main store" }], items: [item("flour", "Flour", { l1: 5 })] };
const annex: StockView = { site: sites[1]!, locations: [{ id: "l2", name: "Annex store" }], items: [item("rice", "Rice", { l2: 3 })] };
const annexTake = {
  id: "t2",
  siteId: "s2",
  startedAt: Date.parse("2026-12-10T07:00:00Z"),
  startedBy: "u1",
  note: null,
  status: "open",
  endedAt: null,
  endedBy: null,
  site: sites[1]!,
  places: 1,
  counted: 0,
  counts: [],
  items: [],
  notCounted: [],
} satisfies StocktakeView;

const answers = () => ({
  "GET /kitchen/sites": { body: sites },
  "GET /kitchen/stock": (c: { path: string }) => ({ body: c.path.includes("site=s2") ? annex : main }),
  "GET /kitchen/stocktakes": { body: { open: null, recent: [] } },
  "POST /kitchen/stocktakes": { status: 201, body: { stocktake: annexTake } },
  "GET /kitchen/stocktakes/t2": { body: annexTake },
  "GET /kitchen/barcodes": { body: [] },
});

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a business with two sites", () => {
  it("starts a stocktake for the site chosen and lists that site's stock", async () => {
    const server = fakeServer(answers());
    const go = vi.fn();
    const { Home } = await import("../src/screens/Home.tsx");
    render(<Home company={company as never} go={go} />);
    await screen.findByText("Bistro, Main");
    fireEvent.change(await screen.findByLabelText("Site"), { target: { value: "s2" } });
    await waitFor(() => expect(server.calls.some((c) => c.path === "/kitchen/stock?site=s2")).toBe(true));
    await screen.findByText("Bistro, Annex");
    fireEvent.click(await screen.findByRole("button", { name: "Start a stocktake" }));
    await waitFor(() => expect(server.sent("/kitchen/stocktakes").find((c) => c.method === "POST")?.body).toEqual({ siteId: "s2" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("take/t2"));
    // The choice stays on the phone for the next screen.
    expect(localStorage.getItem("inventory.orderSite")).toBe("s2");
  });

  it("counts a stocktake of the second site against that site's places, not the first site's", async () => {
    const server = fakeServer(answers());
    const { Stocktake } = await import("../src/screens/Stocktake.tsx");
    render(<Stocktake id="t2" company={company as never} go={() => {}} />);
    await screen.findByRole("heading", { name: "Annex store" });
    expect(server.calls.some((c) => c.path === "/kitchen/stock?site=s2")).toBe(true);
    expect(screen.queryByText("Main store")).toBeNull();
  });

  it("lists the items of the chosen site and offers no choice to a business with one site", async () => {
    localStorage.setItem("inventory.orderSite", "s2");
    fakeServer(answers());
    const { Items } = await import("../src/screens/Items.tsx");
    render(<Items company={company as never} go={() => {}} />);
    await screen.findByText("Rice");
    expect(screen.queryByText("Flour")).toBeNull();
    cleanup();
    fakeServer({ ...answers(), "GET /kitchen/sites": { body: [sites[0]] } });
    render(<Items company={company as never} go={() => {}} />);
    await screen.findByText("Flour");
    expect(screen.queryByLabelText("Site")).toBeNull();
  });
});

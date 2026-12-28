import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StockItem, StocktakeView, StockView } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/*
 * Counting a stocktake in a cellar: the stocktake was opened once with signal, then
 * the phone has none. Everything on screen comes from what the phone kept, and
 * every count stays on the phone.
 */
const company = { id: "co1", name: "Bistro", role: "cook", currency: "EUR" };
const item = (id: string, name: string, unit: string, levels: Record<string, number>, pack?: [string, number]): StockItem => ({
  id,
  ingredientId: `ing-${id}`,
  name,
  unit,
  minQty: null,
  parQty: null,
  step: 0.5,
  packName: pack?.[0] ?? null,
  packSize: pack?.[1] ?? null,
  supply: false,
  levels,
  total: Object.values(levels).reduce((a, b) => a + b, 0),
  low: false,
  countedAt: null,
});
const stock: StockView = {
  site: { id: "s1", name: "Main" },
  locations: [
    { id: "cooler", name: "Cooler" },
    { id: "dry", name: "Dry store" },
  ],
  items: [
    item("milk", "Oat milk", "l", { cooler: 37 }, ["case", 6]),
    item("butter", "Butter", "kg", { cooler: 41 }),
    item("flour", "Flour", "kg", { dry: 43 }),
  ],
};
const take = {
  id: "t1",
  siteId: "s1",
  startedAt: Date.parse("2026-12-10T07:00:00Z"),
  startedBy: "u1",
  note: null,
  status: "open",
  endedAt: null,
  endedBy: null,
  site: { id: "s1", name: "Main" },
  places: 3,
  counted: 0,
  counts: [],
  items: [],
  notCounted: [],
} satisfies StocktakeView;

const kept = (name: string) => JSON.parse(localStorage.getItem(`foodcost.inventory.${name}`) ?? "null");
async function openStocktake(go = vi.fn()) {
  vi.resetModules();
  const offline = await import("../src/offline.ts");
  offline.setCompany(company.id);
  const { Stocktake } = await import("../src/screens/Stocktake.tsx");
  render(<Stocktake id="t1" company={company} go={go} />);
  return { go };
}

beforeEach(() => {
  localStorage.clear();
  for (const [name, value] of Object.entries({
    stock,
    "take.t1": take,
    barcodes: [{ code: "05412345000013", ingredientId: "ing-flour", ingredient: "Flour" }],
  }))
    localStorage.setItem(`foodcost.inventory.co1.${name}`, JSON.stringify(value));
  // jsdom has no scrolling.
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("counting a stocktake without signal", () => {
  it("shows the places to count from what the phone kept, and never the amount it expects", async () => {
    fakeServer({});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await openStocktake();
    expect(screen.getByRole("heading", { name: "Cooler" })).toBeTruthy();
    expect(screen.getByText(/0 of 3 counted/)).toBeTruthy();
    const places = within(screen.getByRole("group", { name: "Location" }));
    expect(places.getByRole("button", { name: "Cooler 0/2" }).getAttribute("aria-pressed")).toBe("true");
    expect(places.getByRole("button", { name: "Dry store 0/1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Oat milk\s*not counted yet/ })).toBeTruthy();
    // People count what is there, not what the screen says should be there (37 l, 41 kg, 43 kg).
    expect(document.body.textContent).not.toMatch(/37|41|43/);
    // Not being able to reach the server is not an error to show.
    expect(screen.queryByText(/No connection/)).toBeNull();
  });

  it("counts an open pack by how full it looks, says it is a guess, and keeps the share on the phone", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await openStocktake();
    fireEvent.click(screen.getByRole("button", { name: /^Oat milk/ }));
    fireEvent.click(screen.getByRole("button", { name: "More Oat milk, cases" }));
    // One whole case and a case of 6 l that is half full: the loose amount is not asked while a share is chosen.
    fireEvent.click(screen.getByRole("button", { name: "½" }));
    expect(screen.queryByRole("button", { name: "More Oat milk, loose l" })).toBeNull();
    expect(screen.getByText("About 9 l in all")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save count" }));
    const row = await screen.findByRole("button", { name: /^Oat milk\s*counted/ });
    expect(row.textContent).toContain("About 1 case + 3 l");
    expect(kept("queue")).toMatchObject([{ itemId: "milk", packs: 1, qty: 0, open: 0.5 }]);
  });

  it("keeps a count of packs and loose amount on the phone and moves on to the next item", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await openStocktake();
    fireEvent.click(screen.getByRole("button", { name: /^Oat milk/ }));
    fireEvent.click(screen.getByRole("button", { name: "More Oat milk, cases" }));
    fireEvent.click(screen.getByRole("button", { name: "More Oat milk, cases" }));
    fireEvent.click(screen.getByRole("button", { name: "More Oat milk, loose l" }));
    // 2 cases of 6 l and half a litre.
    expect(screen.getByText("12.5 l in all")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save count" }));

    const row = await screen.findByRole("button", { name: /^Oat milk\s*counted/ });
    expect(row.textContent).toContain("2 cases + 0.5 l");
    expect(screen.getByText(/1 of 3 counted/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cooler 1/2" })).toBeTruthy();
    // Straight on to the next item not counted yet.
    expect(screen.getByRole("button", { name: /^Butter/ }).getAttribute("aria-expanded")).toBe("true");
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/1 count kept on this phone\. No signal: they'll be sent when it's back\./),
    );
    expect(kept("queue")).toMatchObject([
      { companyId: "co1", itemId: "milk", locationId: "cooler", packs: 2, qty: 0.5, stocktakeId: "t1", label: "Oat milk in Cooler" },
    ]);

    // An item without packs: the amount alone.
    fireEvent.click(screen.getByRole("button", { name: "More Butter, kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Save count" }));
    await screen.findByText(/2 of 3 counted/);
    expect(kept("queue")[1]).toMatchObject({ itemId: "butter", packs: null, qty: 0.5 });
    expect(screen.getByRole("status").textContent).toMatch(/2 counts kept on this phone/);
  });

  it("finds an item by its barcode, in the place where it is kept, without signal", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await openStocktake();
    fireEvent.click(screen.getByRole("button", { name: "Find by barcode" }));
    const field = screen.getByLabelText("Barcode on the pack");
    // A hand scanner types the code and presses Enter; this one leaves off the leading zero.
    fireEvent.change(field, { target: { value: "5412345000013" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByText("Flour, in Dry store")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Dry store" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Flour/ }).getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Find by barcode" }));
    fireEvent.change(screen.getByLabelText("Barcode on the pack"), { target: { value: "999" } });
    fireEvent.keyDown(screen.getByLabelText("Barcode on the pack"), { key: "Enter" });
    expect(await screen.findByText(/No item has barcode 999/)).toBeTruthy();
  });

  it("sends the counts and shows them as counted once the server has them", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": { body: [] },
      "GET /kitchen/stocktakes/t1": () => ({ body: { ...take, counts: saved } }),
      "POST /kitchen/stock/counts": (call) => {
        const counts = (
          call.body as { counts: { eventId: string; itemId: string; locationId: string; qty: number; packs: number | null; at: number }[] }
        ).counts;
        // The server answers with the total: packs of 6 l and the loose amount.
        saved.push(
          ...counts.map((c) => ({
            itemId: c.itemId,
            locationId: c.locationId,
            qty: (c.packs ?? 0) * 6 + c.qty,
            packs: c.packs,
            at: c.at,
            by: "u1",
          })),
        );
        return { body: { results: counts.map((c) => ({ eventId: c.eventId, ok: true })) } };
      },
    });
    const saved: StocktakeView["counts"] = [];
    await openStocktake();
    fireEvent.click(await screen.findByRole("button", { name: /^Oat milk/ }));
    fireEvent.click(screen.getByRole("button", { name: "More Oat milk, cases" }));
    fireEvent.click(screen.getByRole("button", { name: "Save count" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/counts")).toHaveLength(1));
    await waitFor(() => expect(kept("queue")).toEqual([]));
    // Nothing waits on the phone, and the row still says what was counted.
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByRole("button", { name: /^Oat milk\s*counted/ }).textContent).toContain("1 case");
    expect(kept("co1.take.t1").counts).toHaveLength(1);
  });

  it("offers the review instead of counting when the stocktake is finished", async () => {
    localStorage.setItem("foodcost.inventory.co1.take.t1", JSON.stringify({ ...take, status: "finished" }));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const { go } = await openStocktake();
    expect(screen.getByText("This stocktake is finished.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See what changed" }));
    expect(go).toHaveBeenCalledWith("take/t1/review");
  });

  it("counts the places in the order they are walked on the kitchen plan, when the person asks", async () => {
    const mark = (id: string, locationId: string, name: string, x: number, y: number) => ({
      id,
      kind: "storage",
      stationId: null,
      locationId,
      name,
      x,
      y,
      w: 100,
      h: 80,
      rotation: 0,
    });
    fakeServer({
      "GET /kitchen/stocktakes/t1": { body: take },
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": { body: [] },
      // The dry store is at the top of the plan and the cooler lower down: the walk starts at the dry store.
      "GET /kitchen/floor": {
        body: {
          walls: [],
          items: [],
          unplaced: [],
          marks: [mark("m1", "cooler", "Cooler", 100, 600), mark("m2", "dry", "Dry store", 100, 100)],
        },
      },
    });
    await openStocktake();
    expect(screen.getByRole("heading", { name: "Cooler" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Count in walk order" }));
    expect(screen.getByRole("heading", { name: "Dry store" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Count in the order they are set up" }));
    expect(screen.getByRole("heading", { name: "Cooler" })).toBeTruthy();
  });

  it("sets the order the items of a place stand in, and counts in that order afterwards", async () => {
    let order: string[] = [];
    const placed = () => ({
      ...stock,
      items: stock.items.map((x) => (order.includes(x.id) ? { ...x, shelf: { cooler: order.indexOf(x.id) } } : x)),
    });
    const server = fakeServer({
      "GET /kitchen/stocktakes/t1": { body: take },
      "GET /kitchen/stock": () => ({ body: placed() }),
      "GET /kitchen/barcodes": { body: [] },
      "GET /kitchen/floor": { body: { walls: [], items: [], unplaced: [], marks: [] } },
      "PUT /kitchen/stock/locations/cooler/shelf-order": (call) => {
        order = (call.body as { itemIds: string[] }).itemIds;
        return { body: { ok: true } };
      },
    });
    await openStocktake();
    const names = () => [...document.querySelectorAll(".inv-items strong")].map((n) => n.textContent);
    expect(names()).toEqual(["Oat milk", "Butter"]);
    fireEvent.click(screen.getByRole("button", { name: "Set the shelf order of Cooler" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Butter up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save the shelf order" }));
    expect(await screen.findByText("The shelf order of Cooler is saved.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/locations/cooler/shelf-order")[0]?.body).toEqual({ itemIds: ["butter", "milk"] });
    expect(names()).toEqual(["Butter", "Oat milk"]);
  });
});

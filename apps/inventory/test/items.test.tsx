import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberTemplates, standardTemplate } from "@foodcost/ui";
import { ItemDetail, Items } from "../src/screens/Items.tsx";
import type { StockView } from "../src/api.ts";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

const company = { id: "co9", name: "Bistro", role: "cook", currency: "EUR" };
const stock: StockView = {
  site: { id: "s1", name: "Main" },
  locations: [{ id: "dry", name: "Dry store" }],
  items: [
    {
      id: "flour",
      ingredientId: "ing-flour",
      name: "Flour",
      unit: "kg",
      minQty: null,
      parQty: null,
      step: 1,
      packName: null,
      packSize: null,
      supply: false,
      levels: { dry: 10 },
      total: 10,
      low: false,
      countedAt: null,
    },
  ],
};

describe("an item's history page", () => {
  it("has a Back button at the top and the bottom that returns to the screen before", async () => {
    fakeServer({ "GET /kitchen/stock": { body: stock }, "GET /kitchen/stock/items/flour/history": { body: [] } });
    const back = vi.fn();
    render(<ItemDetail id="flour" company={company as never} go={() => {}} back={back} />);
    await screen.findByText("What happened");
    const buttons = screen.getAllByRole("button", { name: "Back" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    fireEvent.click(buttons[1]!);
    expect(back).toHaveBeenCalledTimes(2);
  });

  it("shows the kitchen plan with the places it is kept lit", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/stock/items/flour/history": { body: [] },
      "GET /kitchen/floor": {
        body: {
          walls: [],
          items: [],
          unplaced: [],
          marks: [
            {
              id: "m1",
              kind: "storage",
              stationId: null,
              locationId: "dry",
              name: "Dry store",
              x: 100,
              y: 100,
              w: 120,
              h: 80,
              rotation: 0,
            },
          ],
        },
      },
    });
    render(<ItemDetail id="flour" company={company as never} go={() => {}} back={() => {}} />);
    await screen.findByText("What happened");
    fireEvent.click(screen.getByRole("button", { name: "Where is it kept?" }));
    const mark = await screen.findByRole("img", { name: /Dry store/ });
    expect(mark.className).toContain("fc-kmap__mark--lit");
    expect(server.calls.some((c) => c.path === "/kitchen/floor?siteId=s1&room=kitchen")).toBe(true);
  });
});

describe("the list of everything in stock, for a desk", () => {
  const item = (id: string, name: string, over: Record<string, unknown> = {}) => ({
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
    levels: { dry: 5 },
    total: 5,
    low: false,
    countedAt: null,
    ...over,
  });
  const many: StockView = {
    site: { id: "s1", name: "Main" },
    locations: [{ id: "dry", name: "Dry store" }],
    valueCents: 15000,
    items: [
      item("salt", "Salt", { valueCents: 500 }),
      item("flour", "Flour", { low: true, minQty: 10, parQty: 25, valueCents: 4500 }),
      item("rice", "Rice", { low: true, valueCents: 10000 }),
    ],
  };

  it("sums up the items, their worth and what is low, and filters to what is to order", async () => {
    fakeServer({ "GET /kitchen/stock": { body: many } });
    render(<Items company={company as never} go={() => {}} />);
    expect((await screen.findByTestId("stock-summary")).textContent).toBe("3 items · €150.00 in stock · 2 to order");
    expect(screen.getByText(/keep 10 kg, order up to 25 kg/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "To order 2" }));
    expect(screen.queryByText("Salt")).toBeNull();
    expect(screen.getByText("Flour")).toBeTruthy();
    expect(screen.getByText("Rice")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All 3" }));
    expect(screen.getByText("Salt")).toBeTruthy();
  });

  it("moves with J and K, and finds with a slash, only while no field has the focus", async () => {
    fakeServer({ "GET /kitchen/stock": { body: many } });
    render(<Items company={company as never} go={() => {}} />);
    await screen.findByText("Flour");
    const rows = () => screen.getAllByRole("link").filter((a) => a.classList.contains("fc-linkline"));
    fireEvent.keyDown(document.body, { key: "j" });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(document.activeElement!, { key: "J" });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(document.activeElement!, { key: "k" });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(document.body, { key: "/" });
    const box = screen.getByLabelText("Find an item");
    expect(document.activeElement).toBe(box);
    // Typing a j in the search box is typing, not moving.
    fireEvent.keyDown(box, { key: "j" });
    expect(document.activeElement).toBe(box);
  });

  it("finds with a slash when the business's template put the search box and the chips under the action menu", async () => {
    fakeServer({ "GET /kitchen/stock": { body: many } });
    const standard = standardTemplate("staff");
    rememberTemplates({
      staff: {
        ...standard,
        pages: { ...standard.pages, list: { filters: ["search", "filterRow"], body: ["content"], sidePanel: [], foot: [] } },
      },
    });
    try {
      render(<Items company={company as never} go={() => {}} />);
      await screen.findByText("Salt");
      const box = screen.getByLabelText("Find an item");
      expect(box.closest(".fc-arr__filters")).toBeTruthy();
      expect(screen.getByRole("button", { name: "To order 2" }).closest(".fc-arr__filters")).toBeTruthy();
      fireEvent.keyDown(document.body, { key: "/" });
      expect(document.activeElement).toBe(box);
    } finally {
      rememberTemplates({});
    }
  });
});

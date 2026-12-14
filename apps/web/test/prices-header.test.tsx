import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PriceList } from "../src/screens/Prices.tsx";
import { fakeServer } from "./server.ts";

/* Prices tab: the buttons sit in the header under the title, not at the bottom of a long list. */
const ingredient = (id: string, name: string, priceCents: number | null) => ({
  id,
  name,
  kind: "food",
  pack: priceCents == null ? null : { qty: 1, unit: "kg", priceCents },
});

afterEach(cleanup);

describe("Prices buttons", () => {
  it("are in the header with the title and the count, and still go where they did", async () => {
    fakeServer({
      "GET /kitchen/ingredients": { body: [ingredient("a", "Flour", 250), ingredient("b", "Salt", null)] },
      "GET /kitchen/price-alerts": { body: { ingredients: [], recipes: [], menuItems: [] } },
    });
    const go = vi.fn();
    const { container } = render(<PriceList currency="EUR" role="owner" go={go} />);
    await screen.findByText("Flour");
    const header = container.querySelector("header")!;
    expect(within(header).getByRole("heading", { name: "Prices" })).toBeTruthy();
    expect(within(header).getByText("2 ingredients, 1 without a price")).toBeTruthy();
    for (const [name, path] of [
      ["Add an ingredient", "prices/new"],
      ["Import an invoice", "prices/invoices"],
      ["Vendors", "prices/vendors"],
      ["Price changes", "prices/changes"],
      ["Supplier price changes", "prices/supplier-prices"],
    ] as const) {
      fireEvent.click(within(header).getByRole("button", { name }));
      expect(go).toHaveBeenLastCalledWith(path);
    }
    // Nothing is left under the list.
    expect(container.querySelector(".fc-actions")).toBeNull();
  });

  it("leaves out what a cook may not use", async () => {
    fakeServer({ "GET /kitchen/ingredients": { body: [ingredient("a", "Flour", null)] } });
    const { container } = render(<PriceList currency="EUR" role="cook" go={vi.fn()} />);
    await screen.findByText("Flour");
    const header = container.querySelector("header")!;
    expect(within(header).getByRole("button", { name: "Vendors" })).toBeTruthy();
    expect(within(header).queryByRole("button", { name: "Add an ingredient" })).toBeNull();
    expect(within(header).queryByRole("button", { name: "Price changes" })).toBeNull();
  });
});

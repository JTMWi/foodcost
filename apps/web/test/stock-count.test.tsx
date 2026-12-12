import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StockCount } from "../src/screens/Stock.tsx";
import { fakeServer } from "./server.ts";

/* Counting on the phone app: taps on a stepper are saved in the order they were made, and one that fails undoes only itself. */
const item = (id: string, name: string, level: number) => ({
  id,
  ingredientId: `ing-${id}`,
  name,
  unit: "kg",
  minQty: null,
  parQty: null,
  step: 1,
  packName: null,
  packSize: null,
  levels: { cooler: level },
  total: level,
  low: false,
});
const view = {
  site: { id: "s1", name: "Main" },
  locations: [{ id: "cooler", name: "Cooler" }],
  items: [item("milk", "Milk", 5), item("eggs", "Eggs", 10)],
};
const counts = (calls: { body: unknown }[]) =>
  calls.map((c) => (c.body as { itemId: string; qty: number }).itemId + ":" + (c.body as { qty: number }).qty);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("counting with the steppers", () => {
  it("saves quick taps on one item in the order they were made", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: view },
      "GET /kitchen/apps": { body: { inventory: false } },
      "PUT /kitchen/stock/count": { body: {} },
    });
    render(<StockCount role="owner" go={() => {}} />);
    const more = await screen.findByRole("button", { name: /More Milk, Cooler/ });
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: /More Milk, Cooler/ }));
    await waitFor(() => expect(server.sent("/kitchen/stock/count")).toHaveLength(2));
    expect(counts(server.sent("/kitchen/stock/count"))).toEqual(["milk:6", "milk:7"]);
  });

  it("puts back only the item whose save failed, and leaves the other tap as it was", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: view },
      "GET /kitchen/apps": { body: { inventory: false } },
      "PUT /kitchen/stock/count": (call) =>
        (call.body as { itemId: string }).itemId === "milk" ? { status: 400, body: { error: "Nope." } } : { body: {} },
    });
    render(<StockCount role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /More Milk, Cooler/ }));
    fireEvent.click(screen.getByRole("button", { name: /More Eggs, Cooler/ }));
    expect(await screen.findByText(/Nope\. The count was not saved/)).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Milk, Cooler" }) as HTMLInputElement).value).toBe("5"));
    expect((screen.getByRole("textbox", { name: "Eggs, Cooler" }) as HTMLInputElement).value).toBe("11");
    expect(server.sent("/kitchen/stock/count")).toHaveLength(2);
  });
});

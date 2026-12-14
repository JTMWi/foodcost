import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StockCount } from "../src/screens/Stock.tsx";
import { fakeServer } from "./server.ts";

/* What is left of a recipe kept ready-made: whole servings, rounded down, with the exact amount beside it. */
// Bean stew: servings of 250 g, kept in kg. 1.55 kg is 6.2 servings: 6 whole ones.
const stew = {
  id: "stew",
  ingredientId: "ing-stew",
  name: "Bean stew",
  unit: "kg",
  minQty: null,
  parQty: null,
  step: 0.25,
  packName: null,
  packSize: null,
  made: true,
  recipeId: "r1",
  servings: 6,
  servingQty: 0.25,
  levels: { cooler: 1.55 },
  total: 1.55,
  low: false,
};
const beans = {
  ...stew,
  id: "beans",
  ingredientId: "ing-beans",
  name: "Beans",
  made: false,
  recipeId: null,
  servings: undefined,
  servingQty: undefined,
};
const view = { site: { id: "s1", name: "Main" }, locations: [{ id: "cooler", name: "Cooler" }], items: [stew, beans] };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("servings left of a ready-made recipe in the stock list", () => {
  it("shows whole servings with the exact amount, only for what is made here, and follows a new count", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: view },
      "GET /kitchen/apps": { body: { inventory: false } },
      "PUT /kitchen/stock/count": { body: {} },
    });
    render(<StockCount role="owner" go={() => {}} />);
    expect(await screen.findByText("6 whole servings left (1.55 kg)")).toBeTruthy();
    expect(screen.getAllByText(/whole servings? left/)).toHaveLength(1);

    // One step more: 1.8 kg is 7.2 servings, so 7. One step back and another: 1.3 kg is 5.2, so 5.
    fireEvent.click(screen.getByRole("button", { name: /More Bean stew, Cooler/ }));
    expect(await screen.findByText("7 whole servings left (1.8 kg)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Less Bean stew, Cooler/ }));
    fireEvent.click(screen.getByRole("button", { name: /Less Bean stew, Cooler/ }));
    expect(await screen.findByText("5 whole servings left (1.3 kg)")).toBeTruthy();
    await waitFor(() => expect(server.sent("/kitchen/stock/count")).toHaveLength(3));
  });

  it("says 1 whole serving, and 0 when less than one is left", async () => {
    fakeServer({
      "GET /kitchen/stock": {
        body: { ...view, items: [{ ...stew, servings: 1, levels: { cooler: 0.3 }, total: 0.3 }] },
      },
      "GET /kitchen/apps": { body: { inventory: false } },
      "PUT /kitchen/stock/count": { body: {} },
    });
    render(<StockCount role="owner" go={() => {}} />);
    expect(await screen.findByText("1 whole serving left (0.3 kg)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Less Bean stew, Cooler/ }));
    expect(await screen.findByText("0 whole servings left (0.05 kg)")).toBeTruthy();
  });
});

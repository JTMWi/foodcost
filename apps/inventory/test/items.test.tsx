import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ItemDetail } from "../src/screens/Items.tsx";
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
});

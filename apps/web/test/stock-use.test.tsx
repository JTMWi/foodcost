import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StockUse } from "../src/screens/StockUse.tsx";
import { fakeServer } from "./server.ts";

/* Taking stock off after food is made, sold or thrown away: what is sent, and what the person is told. */
const base = {
  "GET /kitchen/recipes": { body: [{ id: "r1", name: "Dough" }] },
  "GET /kitchen/menu": { body: [] },
  "GET /kitchen/ingredients": { body: [{ id: "i1", name: "Flour" }] },
  "GET /kitchen/stock": { body: { locations: [{ id: "cooler", name: "Cooler" }] } },
  "GET /kitchen/stock/waste-reasons": { body: ["Spoiled"] },
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("taking stock off", () => {
  it("sends the amount and an id for this attempt, and says what came off", async () => {
    const server = fakeServer({
      ...base,
      "POST /kitchen/stock/used": {
        status: 201,
        body: { moves: [{ name: "Flour", locationId: "cooler", qty: 1.5, unit: "kg" }], short: [], skipped: [], problems: [] },
      },
    });
    render(<StockUse role="owner" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Recipe"), { target: { value: "r1" } });
    fireEvent.change(screen.getByLabelText("Servings"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Take it off stock" }));
    expect(await screen.findByText(/Taken off: .*Flour/)).toBeTruthy();
    const sent = server.sent("/kitchen/stock/used")[0]!.body as { kind: string; recipeId: string; qty: number; eventId: string };
    expect([sent.kind, sent.recipeId, sent.qty]).toEqual(["made", "r1", 3]);
    expect(sent.eventId).toMatch(/^[0-9a-f-]{36}$/);
    // One place at the site: nothing to choose, and no place is sent.
    expect(screen.queryByLabelText("Put it in")).toBeNull();
    expect("locationId" in sent).toBe(false);
  });

  it("asks where a prepped recipe kept in stock goes, starting at its first place, and sends the place chosen", async () => {
    const stock = {
      locations: [
        { id: "cooler", name: "Cooler" },
        { id: "freezer", name: "Freezer" },
      ],
      items: [{ recipeId: "r1", levels: { freezer: 2 } }],
    };
    const server = fakeServer({
      ...base,
      "GET /kitchen/recipes": {
        body: [
          { id: "r1", name: "Dough" },
          { id: "r2", name: "Soup" },
        ],
      },
      "GET /kitchen/stock": { body: stock },
      "POST /kitchen/stock/used": {
        status: 201,
        body: {
          moves: [],
          made: { name: "Dough", locationId: "cooler", qty: 1.5, unit: "kg" },
          short: [],
          skipped: [],
          problems: [],
        },
      },
    });
    render(<StockUse role="owner" go={() => {}} />);
    // A recipe that is not kept in stock has no place to go to.
    fireEvent.change(await screen.findByLabelText("Recipe"), { target: { value: "r2" } });
    expect(screen.queryByLabelText("Put it in")).toBeNull();
    fireEvent.change(screen.getByLabelText("Recipe"), { target: { value: "r1" } });
    // It starts at the place the recipe is kept in, not at the first of the list.
    expect(((await screen.findByLabelText("Put it in")) as HTMLSelectElement).value).toBe("freezer");
    fireEvent.change(screen.getByLabelText("Put it in"), { target: { value: "cooler" } });
    fireEvent.click(screen.getByRole("button", { name: "Take it off stock" }));
    expect(await screen.findByText(/Put in stock: 1[.,]5 kg Dough \(Cooler\)/)).toBeTruthy();
    expect((server.sent("/kitchen/stock/used")[0]!.body as { locationId?: string }).locationId).toBe("cooler");
  });

  it("shows the server's words next to the unit when the amount can't be taken off, and sends nothing for a zero", async () => {
    const server = fakeServer({
      ...base,
      "POST /kitchen/stock/used": {
        status: 400,
        body: { error: "Flour is kept in a unit that ml can't be converted to, so nothing was taken off.", field: "unit" },
      },
    });
    render(<StockUse role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Thrown away" }));
    fireEvent.click(screen.getByRole("button", { name: "An ingredient" }));
    fireEvent.change(screen.getByLabelText("Ingredient"), { target: { value: "i1" } });
    fireEvent.click(screen.getByRole("button", { name: "Spoiled" }));
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Take it off stock" }));
    expect(await screen.findByText("Enter a number above 0.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/used")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Take it off stock" }));
    expect(await screen.findByText(/nothing was taken off/)).toBeTruthy();
    await waitFor(() => expect(server.sent("/kitchen/stock/used")).toHaveLength(1));
  });

  it("offers recipes for Prepped, menu items for Sold, and either for Thrown away", async () => {
    fakeServer({
      ...base,
      "GET /kitchen/menu": { body: [{ id: "m1", name: "Pizza" }] },
    });
    render(<StockUse role="owner" go={() => {}} />);
    const option = (label: string) => screen.queryByRole("option", { name: label });
    expect(await screen.findByRole("button", { name: "Prepped" })).toBeTruthy();
    expect(await screen.findByRole("option", { name: "Dough" })).toBeTruthy();
    expect(option("Pizza")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sold" }));
    expect(await screen.findByRole("option", { name: "Pizza" })).toBeTruthy();
    expect(option("Dough")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Thrown away" }));
    fireEvent.click(screen.getByRole("button", { name: "A recipe" }));
    expect(await screen.findByRole("option", { name: "Dough" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "A dish" }));
    expect(await screen.findByRole("option", { name: "Pizza" })).toBeTruthy();
  });
});

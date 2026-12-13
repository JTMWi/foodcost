import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocationItems, StockCount, TrackForm } from "../src/screens/Stock.tsx";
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

describe("opening an item from the count list", () => {
  it("makes the name a link to its editor for people who set up stock, and plain text for others", async () => {
    fakeServer({ "GET /kitchen/stock": { body: view }, "GET /kitchen/apps": { body: { inventory: false } } });
    const go = vi.fn();
    render(<StockCount role="owner" go={go} />);
    fireEvent.click(await screen.findByRole("link", { name: /Milk: change what is kept track of/ }));
    expect(go).toHaveBeenCalledWith("stock/items/milk/count");
    // The amount field stays, so counting is as fast as before.
    expect(screen.getByRole("textbox", { name: "Milk, Cooler" })).toBeTruthy();
    cleanup();
    fakeServer({ "GET /kitchen/stock": { body: view }, "GET /kitchen/apps": { body: { inventory: false } } });
    render(<StockCount role="cook" go={go} />);
    await screen.findByRole("textbox", { name: "Milk, Cooler" });
    expect(screen.queryByRole("link", { name: /Milk/ })).toBeNull();
  });
});

describe("setting up an item", () => {
  it("keeps the step size behind More options and goes back to where it was opened from", async () => {
    const server = fakeServer({ "GET /kitchen/stock": { body: view }, "PATCH /kitchen/stock/items/milk": { body: {} } });
    const go = vi.fn();
    render(<TrackForm id="milk" go={go} back="stock" />);
    const field = (await screen.findByLabelText("Plus and minus buttons move it by")) as HTMLInputElement;
    expect(field.closest("details")?.open).toBe(false);
    expect(screen.queryByText("Buttons change it by")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("stock"));
    expect(server.sent("/kitchen/stock/items/milk")[0]!.body).toMatchObject({ step: 1 });
  });
});

describe("a place in Places and items", () => {
  it("lists its items, opens one from there, and has a pen for the place itself", async () => {
    fakeServer({ "GET /kitchen/stock": { body: view } });
    const go = vi.fn();
    render(<LocationItems id="cooler" go={go} />);
    expect(await screen.findByRole("heading", { name: "Cooler" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: /Milk/ }));
    expect(go).toHaveBeenCalledWith("stock/items/milk/in-cooler");
    fireEvent.click(screen.getByRole("link", { name: "Edit place" }));
    expect(go).toHaveBeenCalledWith("stock/locations/cooler/edit");
  });

  it("says when nothing is kept there", async () => {
    fakeServer({ "GET /kitchen/stock": { body: { ...view, locations: [...view.locations, { id: "dry", name: "Dry store" }] } } });
    render(<LocationItems id="dry" go={() => {}} />);
    expect(await screen.findByText("Nothing is kept track of in this place yet.")).toBeTruthy();
  });
});

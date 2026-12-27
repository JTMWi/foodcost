import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* Setting up stock inside the Stock app (ADR 0046): the items, suppliers and places, with food costing off and nothing about recipes. */
const me = {
  user: { id: "u1", name: "Sam", email: "sam@example.com", twoFactorEnabled: false },
  companies: [{ id: "co1", name: "Bistro" }],
  activeCompany: { id: "co1", name: "Bistro", role: "owner", currency: "EUR" },
};
const stock = {
  site: { id: "s1", name: "Main" },
  locations: [{ id: "l1", name: "Fridge" }],
  items: [],
};
const server = () =>
  fakeServer({
    "GET /me": { body: me },
    "GET /kitchen/apps": { body: { kitchen: false, stock: true, inventory: true, shifts: false, tasks: false } },
    "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
    "GET /kitchen/ingredients": { body: [{ id: "i1", name: "Flour", vendorId: null, pack: { priceCents: 1200, qty: 25, unit: "kg" } }] },
    "GET /kitchen/vendors": { body: [{ id: "v1", name: "Mill Co", conditions: { minOrderCents: 5000 } }] },
    "GET /kitchen/stock": { body: stock },
    "POST /kitchen/ingredients": { status: 201, body: { id: "i2" } },
    "POST /kitchen/stock/items": { status: 201, body: { id: "t1" } },
  });

beforeEach(() => {
  localStorage.clear();
  window.location.hash = "#setup";
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("set up", () => {
  it("lists the items with their pack and price, and says nothing about recipes", async () => {
    server();
    render(<App />);
    expect(await screen.findByText("Flour")).toBeTruthy();
    expect(screen.getByText(/25 kg a pack/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/recipe|dish|menu|margin/i);
  });

  it("adds an item: the ingredient is made, then counted in the chosen place", async () => {
    const fake = server();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Add an item" }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Sugar" } });
    fireEvent.change(screen.getByLabelText("Pack size"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Pack price (optional)"), { target: { value: "7,50" } });
    fireEvent.change(screen.getByLabelText("Order when below"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fake.sent("/kitchen/stock/items")).toHaveLength(1));
    expect(fake.sent("/kitchen/ingredients").find((c) => c.method === "POST")!.body).toMatchObject({
      name: "Sugar",
      pack: { qty: 5, unit: "kg", priceCents: 750 },
    });
    expect(fake.sent("/kitchen/stock/items")[0]!.body).toMatchObject({ ingredientId: "i2", locationIds: ["l1"], minQty: 2 });
  });

  it("shows the suppliers and the places", async () => {
    server();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Suppliers" }));
    expect(await screen.findByText("Mill Co")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Places" }));
    expect(await screen.findByText("Fridge")).toBeTruthy();
  });
});

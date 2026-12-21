import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { setParts } from "../src/api.ts";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* Optional parts (ADR 0034): the tabs follow the switches. Without stock the orders for the kitchen, which sit under Stock, get the tab. */
beforeEach(() => {
  window.location.hash = "";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
  setParts(null);
});

const me = {
  user: { id: "u1", name: "Sam Cook", email: "sam@example.com", twoFactorEnabled: false },
  companies: [{ id: "c1", name: "Bistro" }],
  activeCompany: { id: "c1", name: "Bistro", role: "owner", currency: "EUR" },
};
const show = (apps: object) => {
  fakeServer({
    "GET /setup": { body: { needsFirstUser: false, productName: "Foodcost", startApp: "kitchen", version: "1" } },
    "GET /me": { body: me },
    "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: false, tasks: false, ...apps } },
    "GET /kitchen/open-on": { body: { openOn: null } },
    "GET /kitchen/home": { body: { kitchen: null } },
    "GET /kitchen/home-layout": { body: { layout: null } },
    "GET /kitchen/orders/history": { body: [] },
    "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  });
  render(
    <AppearanceProvider>
      <App />
    </AppearanceProvider>,
  );
};
const tabs = async () => {
  const nav = await screen.findByRole("navigation");
  return within(nav)
    .getAllByRole("link")
    .map((a) => `${a.textContent}:${a.getAttribute("href")}`);
};

describe("the tabs of the phone app", () => {
  it("shows Stock while stock is on, also when the answer does not name it", async () => {
    show({});
    expect(await tabs()).toEqual(["Home:#home", "Ingredients:#prices", "Recipes:#recipes", "Menu:#menu", "Stock:#stock", "Admin:#account"]);
  });

  it("shows Orders in its place with stock off, and opens the orders for an old link to a stock screen", async () => {
    window.location.hash = "#stock/setup";
    show({ stock: false, inventory: false });
    expect(await tabs()).toEqual([
      "Home:#home",
      "Ingredients:#prices",
      "Recipes:#recipes",
      "Menu:#menu",
      "Orders:#stock/orders",
      "Admin:#account",
    ]);
    expect(await screen.findByRole("button", { name: "Book an order" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Back to stock/i })).toBeNull();
  });
});

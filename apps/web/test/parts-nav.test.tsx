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
    .filter((a) => a.getAttribute("data-desk") !== "only")
    .map((a) => `${a.textContent}:${a.getAttribute("href")}`);
};

describe("the tabs of the phone app", () => {
  it("shows Stock while stock is on, also when the answer does not name it", async () => {
    show({});
    expect(await tabs()).toEqual(["Overview:#home", "Kitchen:#prices", "Stock:#stock", "Sales:#stock/orders", "More:#more"]);
  });

  it("shows the screens of the menu a person stands in as a row of links under the header", async () => {
    window.location.hash = "#recipes";
    show({});
    const row = await screen.findByRole("navigation", { name: "Screens of this menu" });
    expect(
      within(row)
        .getAllByRole("link")
        .map((a) => `${a.textContent}:${a.getAttribute("href")}`),
    ).toEqual(["Ingredients:#prices", "Recipes:#recipes", "Menu:#menu", "Settings:#settings/kitchen"]);
    expect(within(row).getByRole("link", { name: "Recipes" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps the menus that do not fit in the bar, and the person's account, under More", async () => {
    window.location.hash = "#more";
    show({});
    expect(await screen.findByRole("heading", { name: "More" })).toBeTruthy();
    const page = within(screen.getByRole("main"));
    expect(page.getByRole("link", { name: "Floor and screens" }).getAttribute("href")).toBe("/admin/#floorPlan");
    expect(page.getByRole("link", { name: "Management" })).toBeTruthy();
    expect(page.getByRole("link", { name: "Admin" }).getAttribute("href")).toBe("#account");
    // The desk sidebar holds the same menus (a phone shows them behind More).
    const side = within(screen.getByRole("navigation", { name: "Main" }));
    expect(side.getByRole("link", { name: "Management" }).getAttribute("data-desk")).toBe("only");
    expect(side.getByRole("link", { name: "More" }).getAttribute("data-desk")).toBe("never");
  });

  it("lists the set-up screens of a menu on its Settings page", async () => {
    window.location.hash = "#settings/kitchen";
    show({});
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nutrition" }).getAttribute("href")).toBe("#prices/nutrition");
    expect(screen.getByRole("link", { name: "Target and VAT" }).getAttribute("href")).toBe("#menu/settings");
  });

  it("shows Orders in its place with stock off, and opens the orders for an old link to a stock screen", async () => {
    window.location.hash = "#stock/setup";
    show({ stock: false, inventory: false });
    expect(await tabs()).toEqual([
      "Overview:#home",
      "Kitchen:#prices",
      "Sales:#stock/orders",
      "Floor and screens:/admin/#floorPlan",
      "More:#more",
    ]);
    expect(await screen.findByRole("button", { name: "Book an order" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Back to stock/i })).toBeNull();
  });
});

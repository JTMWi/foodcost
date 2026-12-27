import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* Stock alone (ADR 0046): with food costing off the Stock app draws nothing about recipes, plans or "made". */
const me = {
  user: { id: "u1", name: "Sam", email: "sam@example.com", twoFactorEnabled: false },
  companies: [{ id: "co1", name: "Bistro" }],
  activeCompany: { id: "co1", name: "Bistro", role: "owner", currency: "EUR" },
};
const RECIPE_WORDS = /recipe|plans?\b|made|dish|menu|production|cost/i;
const server = () =>
  fakeServer({
    "GET /me": { body: me },
    "GET /kitchen/apps": { body: { kitchen: false, stock: true, inventory: true, shifts: false, tasks: false } },
    "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("the Stock app without food costing", () => {
  it("has no Production tab in the Stock menu", async () => {
    window.location.hash = "#orders";
    server();
    render(<App />);
    const row = await screen.findByRole("navigation", { name: "Screens of this menu" });
    const names = within(row)
      .getAllByRole("link")
      .map((a) => a.textContent ?? "");
    expect(names.join(" ")).not.toMatch(RECIPE_WORDS);
    expect(names).toContain("Supplier order");
  });

  it("has no Plans line on Home", async () => {
    window.location.hash = "#home";
    server();
    render(<App />);
    await screen.findByText(/Sam/);
    expect(screen.queryByText("Plans")).toBeNull();
  });

  it("does not open the plans screen", async () => {
    window.location.hash = "#plans";
    const fake = server();
    render(<App />);
    await waitFor(() => expect(fake.calls.some((c) => c.path.endsWith("/kitchen/apps"))).toBe(true));
    await new Promise((done) => setTimeout(done, 50));
    expect(fake.calls.some((c) => c.path.includes("/stock/production"))).toBe(false);
  });
});

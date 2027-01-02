import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* The shared main menus (navigation plan): on a list screen the bar and the row of the Stock menu; in the middle of a count, neither. */
const me = {
  user: { id: "u1", name: "Sam", email: "sam@example.com", twoFactorEnabled: false },
  companies: [{ id: "co1", name: "Bistro" }],
  activeCompany: { id: "co1", name: "Bistro", role: "owner", currency: "EUR" },
};
const server = () =>
  fakeServer({
    "GET /me": { body: me },
    "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: false, tasks: false } },
    "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
    "GET /kitchen/stock/production": { body: [] },
  });

beforeEach(() => {
  localStorage.clear();
  window.location.hash = "#plans";
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("the menus of the stock app", () => {
  it("draws the bar and the Stock menu's screens on a list screen, with Production as the one on show", async () => {
    server();
    render(<App />);
    const row = await screen.findByRole("navigation", { name: "Screens of this menu" });
    expect(
      within(row)
        .getAllByRole("link")
        .map((a) => `${a.textContent}:${a.getAttribute("href")}`),
    ).toEqual([
      "Count:/#stock",
      "Suppliers:/#prices/vendors",
      "Supplier order:#orders",
      "Production:#plans",
      "Places and items:/#stock/setup",
      "Numbers:#numbers",
      "Temperatures:#temperatures",
      "Food safety:/admin/#foodSafety",
      "Settings:/#settings/stock",
    ]);
    expect(within(row).getByRole("link", { name: "Production" }).getAttribute("aria-current")).toBe("page");
    const bar = within(screen.getByRole("navigation", { name: "Main" }));
    expect(bar.getByRole("link", { name: "Stock" }).getAttribute("aria-current")).toBe("page");
    expect(bar.getByRole("link", { name: "Kitchen" }).getAttribute("href")).toBe("/#prices");
    // The same wide layout with the sidebar as every other app on a monitor, whoever the person is.
    expect(document.querySelector(".fc-screen")?.className).toBe("fc-screen fc-screen--desk");
  });

  it("leaves them out in the middle of a count", async () => {
    window.location.hash = "#move/received";
    const fake = server();
    render(<App />);
    // The app is ready once the apps are read; the count itself waits for its own data.
    await waitFor(() => expect(fake.calls.some((c) => c.path.endsWith("/kitchen/apps"))).toBe(true));
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Screens of this menu" })).toBeNull();
    // With no sidebar there is nothing to leave room for: a count stays the phone-wide column.
    expect(document.querySelector(".fc-screen")?.className).toBe("fc-screen");
  });
});

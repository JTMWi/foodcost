import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { setInstall } from "@foodcost/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* What each role gets from the app, and what it is called in an install that only plans shifts. */
const me = (role: string) => ({ user: { id: "u1", name: "Ana" }, activeCompany: { id: "co1", name: "Bistro", role, currency: "EUR" } });
const lists = {
  "GET /kitchen/people": { body: { people: [{ id: "p1" }, { id: "p2" }, { id: "p3" }] } },
  "GET /kitchen/positions": { body: [{ id: "a" }, { id: "b" }] },
  "GET /kitchen/sites": { body: [{ id: "s1" }] },
};

beforeEach(() => {
  window.location.hash = "";
  setInstall({ productName: "Foodcost", startApp: "kitchen" });
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the shift planning app", () => {
  it("shows an owner what is set up, and the way back to food costing", async () => {
    fakeServer({
      "GET /me": { body: me("owner") },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: true } },
      ...lists,
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Shifts" })).toBeTruthy();
    // 3 people, 2 positions, 1 site.
    const main = within(screen.getByRole("main"));
    await waitFor(() => expect(main.getByRole("link", { name: /^People/ }).textContent).toMatch(/3$/));
    expect(main.getByRole("link", { name: /^Positions/ }).textContent).toMatch(/2$/);
    expect(main.getByRole("link", { name: /^Sites/ }).textContent).toMatch(/1$/);
    expect(screen.getByRole("link", { name: /^Food costing/ }).getAttribute("href")).toBe("/");
    const nav = within(screen.getByRole("navigation"));
    expect(nav.getAllByRole("link").map((a) => a.textContent)).toEqual(["Shifts", "Roster", "People", "You"]);
    expect(main.getByRole("link", { name: /^Roster/ }).getAttribute("href")).toBe("#roster");
    expect(nav.getByRole("link", { name: "You" }).getAttribute("href")).toBe("/#account");
  });

  it("carries the install's own name where only shifts are planned, and offers no food costing", async () => {
    setInstall({ productName: "Shifty", startApp: "shifts" });
    fakeServer({
      "GET /me": { body: me("admin") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
      ...lists,
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Shifty" })).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole("main")).getByRole("link", { name: /^People/ }).textContent).toMatch(/3$/));
    expect(screen.queryByRole("link", { name: /^Food costing/ })).toBeNull();
    expect(screen.queryByText("Other apps")).toBeNull();
  });

  it("asks ordinary staff for nothing and reads no list of people for them, whatever the address", async () => {
    window.location.hash = "#people";
    const server = fakeServer({
      "GET /me": { body: me("cook") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
    });
    render(<App />);
    expect(await screen.findByText(/Your shifts will show here once your manager plans them/)).toBeTruthy();
    expect(
      within(screen.getByRole("navigation"))
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Shifts", "You"]);
    expect(server.calls.map((c) => c.path)).toEqual(["/me", "/kitchen/apps"]);
  });

  it("says who can switch it on where the business doesn't use shift planning", async () => {
    const server = fakeServer({
      "GET /me": { body: me("manager") },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: false } },
    });
    render(<App />);
    expect(await screen.findByText(/Shift planning is switched off for this business/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open You" }).getAttribute("href")).toBe("/#account");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(server.sent("/kitchen/people")).toEqual([]);
  });

  it("sends someone who isn't signed in to the front door", async () => {
    fakeServer({ "GET /me": { status: 401, body: { error: "Sign in first." } } });
    render(<App />);
    expect(await screen.findByText("Sign in to Foodcost first. Shift planning uses the same account.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/");
  });
});

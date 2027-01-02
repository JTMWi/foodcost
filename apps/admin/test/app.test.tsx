import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* The back office opens only for roles that may enter, and shows each person what their role may use. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  window.location.hash = "";
});

const me = (role: string, permissions: string[]) => ({
  user: { id: "u1", name: "Ann", email: "ann@example.com", twoFactorEnabled: true },
  companies: [{ id: "c1", name: "Bistro" }],
  activeCompany: { id: "c1", name: "Bistro", role, roles: [role], permissions, currency: "EUR" },
});
const apps = { kitchen: true, inventory: true, shifts: true, tasks: false };
const show = () =>
  render(
    <AppearanceProvider>
      <App />
    </AppearanceProvider>,
  );

describe("the back office", () => {
  it("shows an owner the hub with its groups and links", async () => {
    const server = fakeServer({
      "GET /me": {
        body: me("owner", ["backoffice.enter", "settings.write", "roles.read", "staff.read", "cost.read"]),
      },
      "GET /kitchen/backoffice": { body: { ok: true } },
      "GET /kitchen/apps": { body: apps },
      "GET /kitchen/server-settings/mine": { body: { keeper: true } },
    });
    show();
    expect(await screen.findByRole("heading", { name: "Back office" })).toBeTruthy();
    const main = document.querySelector(".bo-main") as HTMLElement;
    for (const name of ["People and access", "Staff", "Business", "Integrations", "Security", "Data"])
      expect(within(main).getByRole("heading", { name })).toBeTruthy();
    expect(within(main).getByRole("link", { name: /Team/ }).getAttribute("href")).toBe("#team");
    expect(
      within(main)
        .getByRole("link", { name: /People and contracts/ })
        .getAttribute("href"),
    ).toBe("/shifts/#people");
    expect(
      within(main)
        .getByRole("link", { name: /Server settings/ })
        .getAttribute("href"),
    ).toBe("#server");
    expect(server.sent("/kitchen/backoffice")).toHaveLength(1);
  });

  it("lists the main menus in the sidebar and opens the screens of the one you stand in", async () => {
    window.location.hash = "#roles";
    fakeServer({
      "GET /me": {
        body: me("owner", ["backoffice.enter", "settings.write", "roles.read", "staff.read", "cost.read"]),
      },
      "GET /kitchen/backoffice": { body: { ok: true } },
      "GET /kitchen/apps": { body: apps },
      "GET /kitchen/server-settings/mine": { body: { keeper: true } },
      "GET /kitchen/roles": { body: [] },
    });
    show();
    const side = await screen.findByRole("navigation", { name: "Main" });
    expect(within(side).queryByRole("list", { name: "Management" })).toBeNull();
    expect(within(side).getByRole("link", { name: "Management" }).getAttribute("aria-current")).toBe("page");
    // The screens of the menu are tabs along the top of the page, not a fold-out in the sidebar.
    const tabs = screen.getByRole("navigation", { name: "Screens of this menu" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((a) => `${a.textContent}:${a.getAttribute("href")}`),
    ).toEqual(expect.arrayContaining(["Team:#team", "Roles:#roles", "Server:#server", "Texts:#texts", "Two-step sign-in:#twoStep"]));
    expect(within(tabs).getByRole("link", { name: "Roles" }).getAttribute("aria-current")).toBe("page");
    expect(within(side).getByRole("link", { name: "Staff" }).getAttribute("href")).toMatch(/shifts/);
  });

  it("says how each part stands on its card, and lists first what needs a look", async () => {
    const hour = 3600_000;
    fakeServer({
      "GET /me": { body: me("owner", ["backoffice.enter", "settings.write", "device.read"]) },
      "GET /kitchen/backoffice": { body: { ok: true } },
      "GET /kitchen/apps": { body: apps },
      "GET /kitchen/server-settings/mine": { body: { keeper: false } },
      "GET /kitchen/team": { body: { members: [{}, {}, {}], invitations: [{}], roles: [] } },
      // Three screens: one seen just now, one silent for three hours, one that came back with a backup and is not paired.
      "GET /kitchen/screens": {
        body: {
          screens: [
            { paired: true, lastSeenAt: Date.now() },
            { paired: true, lastSeenAt: Date.now() - 3 * hour },
            { paired: false, lastSeenAt: null },
          ],
        },
      },
      "GET /kitchen/backups/health": { body: { notice: "failed" } },
      "GET /kitchen/backoffice/two-step": { body: { twoStep: false, mine: true, without: ["Ann", "Bo"] } },
      "GET /kitchen/push/settings": { body: { available: true, enabled: true } },
    });
    show();
    const main = within((await screen.findByRole("heading", { name: "Back office" })).closest(".bo-main") as HTMLElement);
    const look = within(await main.findByRole("region", { name: "Needs a look" }));
    expect(look.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Screens3 screens · 1 is not paired · 1 has not been seen for an hour",
      "BackupsThe last nightly backup failed",
    ]);
    expect(look.getByRole("link", { name: /Backups/ }).getAttribute("href")).toBe("#backups");
    const cards = within(main.getByRole("region", { name: "People and access" }));
    expect(cards.getByRole("link", { name: /Team/ }).textContent).toContain("3 people · 1 invitation waits for an answer");
    expect(main.getByText("Not asked · 2 people who can enter have no two-step sign-in")).toBeTruthy();
    expect(
      main.getByText("On: food costing, stock, the Stock app, the till, shift planning, store screens, floor plan, food safety"),
    ).toBeTruthy();
    expect(main.getByText("On")).toBeTruthy();
  });

  it("says on the wages card what share of last week's sales went on wages, and nothing when there are no sales", async () => {
    const routes = (lines: object[]) => ({
      "GET /me": { body: me("owner", ["backoffice.enter", "settings.write", "labour.read"]) },
      "GET /kitchen/backoffice": { body: { ok: true } },
      "GET /kitchen/apps": { body: apps },
      "GET /kitchen/server-settings/mine": { body: { keeper: false } },
      "GET /kitchen/roster/labour/last-week": { body: { week: "2027-01-04", lines } },
    });
    fakeServer(
      routes([
        { salesCents: 90000, plannedPercent: 24, workedPercent: 22.5 },
        { salesCents: 50000, plannedPercent: 30, workedPercent: null },
        { salesCents: null, plannedPercent: null, workedPercent: null },
      ]),
    );
    show();
    await screen.findByRole("heading", { name: "Back office" });
    const link = await screen.findByRole("link", { name: /Wages and sales/ });
    await waitFor(() => expect(link.textContent).toContain("Last week, wages were 22,5 to 30 % of sales"));
    expect(link.getAttribute("href")).toBe("/shifts/#roster");
    cleanup();
    fakeServer(routes([{ salesCents: null, plannedPercent: null, workedPercent: null }]));
    show();
    await waitFor(() => expect(screen.getByRole("link", { name: /Wages and sales/ }).textContent).toContain("No sales for last week yet"));
  });

  it("says a cook can't open it, and asks the server nothing more", async () => {
    const server = fakeServer({ "GET /me": { body: me("cook", ["recipe.read"]) } });
    show();
    expect(await screen.findByText("Your role can't open the back office. Ask an owner or admin if you need it.")).toBeTruthy();
    expect(server.calls.map((c) => c.path)).toEqual(["/me"]);
  });

  it("follows the server when it refuses, even for a role that looked allowed", async () => {
    fakeServer({
      "GET /me": { body: me("manager", ["backoffice.enter", "staff.read"]) },
      "GET /kitchen/backoffice": { status: 403, body: { error: "Not allowed." } },
    });
    show();
    expect(await screen.findByText("Your role can't open the back office. Ask an owner or admin if you need it.")).toBeTruthy();
  });

  it("sends someone who is not signed in to the app", async () => {
    fakeServer({ "GET /me": { status: 401, body: { error: "Sign in first." } } });
    show();
    expect(await screen.findByText(/Sign in to .* first/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open / }).getAttribute("href")).toBe("/");
  });

  it("opens the screen a link names, and falls back to the overview for one the role may not use", async () => {
    fakeServer({
      "GET /me": { body: me("manager", ["backoffice.enter", "staff.read"]) },
      "GET /kitchen/backoffice": { body: { ok: true } },
      "GET /kitchen/apps": { body: apps },
    });
    window.location.hash = "#backups";
    show();
    expect(await screen.findByRole("heading", { name: "Back office" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Backups" })).toBeNull());
  });
});

describe("the template editor", () => {
  it("opens for whoever sees the Templates entry, and not for a role without it", async () => {
    fakeServer({
      "GET /me": { body: me("owner", ["backoffice.enter", "settings.write"]) },
      "GET /kitchen/backoffice": { body: { ok: true } },
      "GET /kitchen/apps": { body: apps },
      "GET /kitchen/templates": { body: { templates: [] } },
      "GET /kitchen/look": { body: { look: null } },
      "GET /kitchen/template": { body: { template: null } },
    });
    window.location.hash = "#template/standard-backOffice/list";
    show();
    expect(await screen.findByRole("heading", { name: "Standard template" })).toBeTruthy();
    cleanup();
    fakeServer({
      "GET /me": { body: me("manager", ["backoffice.enter", "staff.read"]) },
      "GET /kitchen/backoffice": { body: { ok: true } },
      "GET /kitchen/apps": { body: apps },
      // the first screen's editor may still be loading its live template when the second server replaces the first
      "GET /kitchen/template": { body: { template: null } },
    });
    show();
    expect(await screen.findByRole("heading", { name: "Back office" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Standard template" })).toBeNull());
  });
});

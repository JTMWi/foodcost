import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import type { Apps, Me } from "../src/api.ts";
import { Account } from "../src/screens/Account.tsx";
import { fakeServer } from "./server.ts";

/* Tasks are an add-on of shift planning: an owner or admin switches them on under Admin, Apps. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me = (role: string): Me => ({
  user: { id: "u1", name: "Ann", email: "ann@example.com", twoFactorEnabled: true },
  companies: [{ id: "c1", name: "Bistro" }],
  activeCompany: { id: "c1", name: "Bistro", role, currency: "EUR" },
});
const show = (role: string, apps: Apps) =>
  render(
    <AppearanceProvider>
      <Account me={me(role)} apps={apps} onApps={vi.fn()} onSignedOut={vi.fn()} onSwitched={vi.fn()} />
    </AppearanceProvider>,
  );
const routes = {
  "GET /kitchen/backups/health": { body: { notice: null } },
  "GET /kitchen/server-settings/mine": { body: { keeper: false } },
  "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels" } },
  "PUT /kitchen/apps": { body: {} },
};

describe("the Tasks add-on switch", () => {
  it("is offered to an owner when shift planning is on, and sends the choice", async () => {
    const server = fakeServer(routes);
    show("owner", { kitchen: true, inventory: true, shifts: true, tasks: false });
    const group = await screen.findByRole("group", { name: "Tasks (add-on for shift planning)" });
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    await waitFor(() => expect(server.sent("/kitchen/apps").some((c) => c.method === "PUT")).toBe(true));
    expect(server.sent("/kitchen/apps").at(-1)?.body).toEqual({ tasks: true });
  });

  it("is not offered while shift planning is off", async () => {
    fakeServer(routes);
    show("owner", { kitchen: true, inventory: true, shifts: false, tasks: false });
    await screen.findByText("Bistro");
    expect(screen.queryByText("Tasks (add-on for shift planning)")).toBeNull();
  });

  it("is not offered to a manager", async () => {
    fakeServer(routes);
    show("manager", { kitchen: true, inventory: true, shifts: true, tasks: false });
    await screen.findByText("Bistro");
    expect(screen.queryByText("Tasks (add-on for shift planning)")).toBeNull();
  });
});

describe("which update is running", () => {
  it("says the version and the build, from the server", async () => {
    fakeServer({ ...routes, "GET /setup": { body: { version: { version: "0.1.0", build: "5c444bf" } } } });
    show("cook", { kitchen: true, inventory: true, shifts: false, tasks: false });
    expect(await screen.findByText("Version 0.1.0, build 5c444bf")).toBeTruthy();
  });

  it("says only the version when the build is not known", async () => {
    fakeServer({ ...routes, "GET /setup": { body: { version: { version: "0.1.0", build: null } } } });
    show("cook", { kitchen: true, inventory: true, shifts: false, tasks: false });
    expect(await screen.findByText("Version 0.1.0")).toBeTruthy();
  });
});
